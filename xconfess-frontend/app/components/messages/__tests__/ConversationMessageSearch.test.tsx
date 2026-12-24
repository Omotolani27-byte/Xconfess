import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  ConversationMessageSearch,
  type ConversationSearchMessage,
} from "../ConversationMessageSearch";

afterEach(() => {
  jest.restoreAllMocks();
});

const currentConversationMessages: ConversationSearchMessage[] = [
  {
    id: 11,
    decryptedContent: "First private note",
    decryptedReply: null,
    hasReply: false,
  },
  {
    id: 12,
    decryptedContent: "A different thought",
    decryptedReply: "Second private note",
    hasReply: true,
  },
  {
    id: 13,
    decryptedContent: "Deleted private note",
    decryptedReply: null,
    hasReply: false,
    isDeleted: true,
  },
  {
    id: 14,
    decryptedContent: "Also deleted private note",
    decryptedReply: null,
    hasReply: false,
    deletedAt: "2025-01-01T00:00:00.000Z",
  },
];

describe("ConversationMessageSearch", () => {
  it("finds current-conversation messages and supports keyboard navigation without a request", async () => {
    const user = userEvent.setup();
    const onNavigate = jest.fn();
    const fetchSpy = jest.spyOn(global, "fetch");
    const logSpy = jest
      .spyOn(console, "log")
      .mockImplementation(() => undefined);
    jest.spyOn(console, "debug").mockImplementation(() => undefined);
    jest.spyOn(console, "info").mockImplementation(() => undefined);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    const { container } = render(
      <ConversationMessageSearch
        messages={currentConversationMessages}
        onNavigate={onNavigate}
      />,
    );
    const search = screen.getByRole("searchbox", {
      name: "Search this conversation",
    });
    const originalSearch = window.location.search;

    await user.type(search, "private note");

    expect(screen.getByRole("status")).toHaveTextContent("1 of 2");
    expect(window.location.search).toBe(originalSearch);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
    expect(container).not.toHaveTextContent("Deleted private note");
    expect(container).not.toHaveTextContent("Also deleted private note");

    fireEvent.keyDown(search, { key: "Enter" });
    expect(onNavigate).toHaveBeenLastCalledWith(11);

    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(screen.getByRole("status")).toHaveTextContent("2 of 2");
    expect(onNavigate).toHaveBeenLastCalledWith(12);

    fireEvent.keyDown(search, { key: "ArrowUp" });
    expect(screen.getByRole("status")).toHaveTextContent("1 of 2");
    expect(onNavigate).toHaveBeenLastCalledWith(11);
  });

  it("reports no matches and recovers when the query is corrected", async () => {
    const user = userEvent.setup();
    render(
      <ConversationMessageSearch
        messages={currentConversationMessages}
        onNavigate={jest.fn()}
      />,
    );
    const search = screen.getByRole("searchbox", {
      name: "Search this conversation",
    });

    await user.type(search, "not in this thread");
    expect(screen.getByRole("status")).toHaveTextContent("No matches");
    expect(
      screen.getByRole("button", { name: "Next matching message" }),
    ).toBeDisabled();

    await user.clear(search);
    await user.type(search, "first private");
    expect(screen.getByRole("status")).toHaveTextContent("1 of 1");
    expect(
      screen.getByRole("button", { name: "Next matching message" }),
    ).toBeEnabled();
  });
});
