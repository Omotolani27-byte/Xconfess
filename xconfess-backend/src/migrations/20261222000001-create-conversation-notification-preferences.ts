import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateConversationNotificationPreferences20261222000001
  implements MigrationInterface
{
  name = 'CreateConversationNotificationPreferences20261222000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "conversation_notification_preferences" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "owner_user_id" integer NOT NULL,
        "confession_id" uuid NOT NULL,
        "sender_id" uuid NOT NULL,
        "muted" boolean NOT NULL DEFAULT false,
        "priority" boolean NOT NULL DEFAULT false,
        CONSTRAINT "PK_conversation_notification_preferences" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_conversation_notification_preferences_owner_thread"
          UNIQUE ("owner_user_id", "confession_id", "sender_id"),
        CONSTRAINT "FK_conversation_notification_preferences_owner"
          FOREIGN KEY ("owner_user_id") REFERENCES "user"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_conversation_notification_preferences_confession"
          FOREIGN KEY ("confession_id") REFERENCES "anonymous_confessions"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_conversation_notification_preferences_sender"
          FOREIGN KEY ("sender_id") REFERENCES "anonymous_user"("id") ON DELETE CASCADE
      );
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE "conversation_notification_preferences";
    `);
  }
}
