import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('notification_channel_verifications')
@Index(['userId', 'tokenHash'], { unique: true })
export class NotificationChannelVerification {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'integer' })
  userId: number;

  @Column({ name: 'channel', type: 'varchar', length: 16 })
  channel: 'email';

  @Column({ name: 'destination_hash', type: 'varchar', length: 64 })
  destinationHash: string;

  @Column({ name: 'destination_encrypted', type: 'text' })
  destinationEncrypted: string;

  @Column({ name: 'destination_iv', type: 'varchar', length: 32 })
  destinationIv: string;

  @Column({ name: 'destination_tag', type: 'varchar', length: 32 })
  destinationTag: string;

  @Column({ name: 'token_hash', type: 'varchar', length: 64 })
  tokenHash: string;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @Column({ name: 'consumed_at', type: 'timestamptz', nullable: true })
  consumedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
