import { defineEntity, p } from "@mikro-orm/core";

/**
 * A named lease that stops overlapping runs of a background job.
 * The holder owns the lock until `expiresAt` unless it is released earlier.
 */
const JobLockSchema = defineEntity({
  name: "JobLock",
  tableName: "job_lock",
  properties: {
    name: p.string().columnType("text").primary(),
    token: p.uuid(),
    expiresAt: p.datetime(),
  },
});

/** @internal */
export class JobLock extends JobLockSchema.class {}

JobLockSchema.setClass(JobLock);
