import { Entity, Column, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity('conversation_notification_preferences')
@Index(
  'UQ_conversation_notification_preferences_owner_thread',
  ['ownerUserId', 'confessionId', 'senderId'],
  { unique: true },
)
export class ConversationNotificationPreference {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'owner_user_id', type: 'int' })
  ownerUserId: number;

  @Column({ name: 'confession_id', type: 'uuid' })
  confessionId: string;

  @Column({ name: 'sender_id', type: 'uuid' })
  senderId: string;

  @Column({ default: false })
  muted: boolean;

  @Column({ default: false })
  priority: boolean;
}
