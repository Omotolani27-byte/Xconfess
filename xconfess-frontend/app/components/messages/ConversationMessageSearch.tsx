"use client";

import { useMemo, useState, type KeyboardEvent } from "react";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";

export interface ConversationSearchMessage {
  id: number;
  decryptedContent: string;
  decryptedReply: string | null;
  hasReply: boolean;
  isDeleted?: boolean;
  deleted?: boolean;
  deletedAt?: string | null;
  deleted_at?: string | null;
}

interface ConversationMessageSearchProps {
  messages: ConversationSearchMessage[];
  onNavigate: (messageId: number) => void;
}

function isDeletedMessage(message: ConversationSearchMessage): boolean {
  return Boolean(
    message.isDeleted ||
    message.deleted ||
    message.deletedAt ||
    message.deleted_at,
  );
}

export function ConversationMessageSearch({
  messages,
  onNavigate,
}: ConversationMessageSearchProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const normalizedQuery = query.trim().toLocaleLowerCase();

  const matches = useMemo(() => {
    if (!normalizedQuery) return [];
    return messages.filter((message) => {
      if (isDeletedMessage(message)) return false;
      return (
        message.decryptedContent
          .toLocaleLowerCase()
          .includes(normalizedQuery) ||
        (message.hasReply &&
          message.decryptedReply?.toLocaleLowerCase().includes(normalizedQuery))
      );
    });
  }, [messages, normalizedQuery]);

  const activeMatchIndex =
    matches.length > 0 ? activeIndex % matches.length : 0;

  const navigate = (direction: -1 | 1) => {
    if (matches.length === 0) return;
    const nextIndex =
      (activeMatchIndex + direction + matches.length) % matches.length;
    setActiveIndex(nextIndex);
    onNavigate(matches[nextIndex].id);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      setQuery("");
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      navigate(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Enter" && matches.length > 0) {
      event.preventDefault();
      onNavigate(matches[activeMatchIndex].id);
    }
  };

  return (
    <div className="flex items-center gap-2 border-b border-gray-200 bg-white px-3 py-2 dark:border-gray-800 dark:bg-gray-950">
      <Input
        type="search"
        aria-label="Search this conversation"
        placeholder="Search this conversation"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(0);
        }}
        onKeyDown={handleKeyDown}
        autoComplete="off"
        className="h-9 min-w-0 px-3 py-2"
      />
      {normalizedQuery && (
        <>
          <span
            role="status"
            aria-live="polite"
            className="whitespace-nowrap text-xs text-gray-500"
          >
            {matches.length === 0
              ? "No matches"
              : `${activeMatchIndex + 1} of ${matches.length}`}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Previous matching message"
            disabled={matches.length === 0}
            onClick={() => navigate(-1)}
            className="px-2"
          >
            Previous
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Next matching message"
            disabled={matches.length === 0}
            onClick={() => navigate(1)}
            className="px-2"
          >
            Next
          </Button>
        </>
      )}
    </div>
  );
}
