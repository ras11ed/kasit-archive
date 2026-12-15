
import {
  pgTable,
  uuid,
  varchar,
  text,
  bigint,
  timestamp,
  pgEnum,
  boolean,
} from "drizzle-orm/pg-core";

export const documentStatusEnum = pgEnum("document_status", [
  "uploaded",
  "processing",
  "indexed",
  "failed",
]);
export const globalRoleEnum = pgEnum("global_role", [
  "system_admin",
  "user",
]);
export const departments = pgTable("departments", {
  id: uuid("id").defaultRandom().primaryKey(),

  name: varchar("name", { length: 100 }).notNull(),

  code: varchar("code", { length: 20 }).notNull().unique(),

  isActive: boolean("is_active").default(true).notNull(),

  createdAt: timestamp("created_at", {
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),
});

export const specializations = pgTable("specializations", {
  id: uuid("id").defaultRandom().primaryKey(),

  name: varchar("name", { length: 100 }).notNull(),

  departmentId: uuid("department_id")
    .notNull()
    .references(() => departments.id),

  createdAt: timestamp("created_at", {
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),
});

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),

  auth0Id: varchar("auth0_id", { length: 255 }).notNull().unique(),

  email: varchar("email", { length: 255 }).notNull().unique(),

  name: varchar("name", { length: 255 }).notNull(),

  globalRole: globalRoleEnum("global_role")
    .default("user")
    .notNull(),

  isActive: boolean("is_active").default(true).notNull(),

  createdAt: timestamp("created_at", {
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),
});

export const documents = pgTable("documents", {
  id: uuid("id").defaultRandom().primaryKey(),

  fileName: varchar("file_name", { length: 255 }).notNull(),

  fileType: varchar("file_type", { length: 100 }).notNull(),

  fileSize: bigint("file_size", { mode: "number" }).notNull(),

  storagePath: text("storage_path").notNull(),

  status: documentStatusEnum("status")
    .default("uploaded")
    .notNull(),

  createdAt: timestamp("created_at", {
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),
});
