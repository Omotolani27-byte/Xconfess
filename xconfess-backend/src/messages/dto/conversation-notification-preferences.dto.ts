import { IsBoolean } from 'class-validator';

export class ConversationNotificationPreferencesDto {
  @IsBoolean()
  muted: boolean;

  @IsBoolean()
  priority: boolean;
}
