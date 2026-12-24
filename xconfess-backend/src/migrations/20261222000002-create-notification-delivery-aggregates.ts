import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateNotificationDeliveryAggregates20261222000002
  implements MigrationInterface
{
  name = 'CreateNotificationDeliveryAggregates20261222000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "notification_delivery_aggregates" (
        "bucket_start" timestamptz NOT NULL,
        "outcome" varchar(16) NOT NULL,
        "event_count" bigint NOT NULL DEFAULT 0,
        CONSTRAINT "PK_notification_delivery_aggregates"
          PRIMARY KEY ("bucket_start", "outcome"),
        CONSTRAINT "CHK_notification_delivery_aggregates_outcome"
          CHECK ("outcome" IN ('queued', 'sent', 'skipped', 'retried', 'failed'))
      );
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "notification_delivery_aggregates"');
  }
}
