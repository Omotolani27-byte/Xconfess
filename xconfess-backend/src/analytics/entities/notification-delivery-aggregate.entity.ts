import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('notification_delivery_aggregates')
export class NotificationDeliveryAggregate {
  @PrimaryColumn({ name: 'bucket_start', type: 'timestamp with time zone' })
  bucketStart: Date;

  @PrimaryColumn({ type: 'varchar', length: 16 })
  outcome: string;

  @Column({ name: 'event_count', type: 'bigint', default: 0 })
  eventCount: string;
}
