import { MigrationInterface, QueryRunner } from 'typeorm';

export class NotificationPolicyDelivery20261222000001
  implements MigrationInterface
{
  name = 'NotificationPolicyDelivery20261222000001';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "notification_preferences"
      ADD COLUMN IF NOT EXISTS "email_address_verified" boolean NOT NULL DEFAULT false;
    `);
    await queryRunner.query(`
      ALTER TABLE "notifications"
      ADD COLUMN IF NOT EXISTS "email_delivery_status" varchar(16),
      ADD COLUMN IF NOT EXISTS "email_delivery_updated_at" timestamptz;
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "notification_channel_verifications" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" integer NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
        "channel" varchar(16) NOT NULL,
        "destination_hash" varchar(64) NOT NULL,
        "destination_encrypted" text NOT NULL,
        "destination_iv" varchar(32) NOT NULL,
        "destination_tag" varchar(32) NOT NULL,
        "token_hash" varchar(64) NOT NULL,
        "expires_at" timestamptz NOT NULL,
        "consumed_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_notification_channel_verifications_user_token"
          UNIQUE ("user_id", "token_hash")
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_notification_channel_verifications_expiry"
      ON "notification_channel_verifications" ("expires_at");
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "idx_notification_channel_verifications_expiry";
    `);
    await queryRunner.query(`
      DROP TABLE IF EXISTS "notification_channel_verifications";
    `);
    await queryRunner.query(`
      ALTER TABLE "notifications"
      DROP COLUMN IF EXISTS "email_delivery_updated_at",
      DROP COLUMN IF EXISTS "email_delivery_status";
    `);
    await queryRunner.query(`
      ALTER TABLE "notification_preferences"
      DROP COLUMN IF EXISTS "email_address_verified";
    `);
  }
}
