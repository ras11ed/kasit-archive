
import {
  pgTable,
  uuid,
  varchar,
  text,
  bigint,
  integer,
  jsonb,
  timestamp,
  pgEnum,
  boolean,
  uniqueIndex,
} from "drizzle-orm/pg-core";

// ==========================================
// ENUMS
// ==========================================

export const documentStatusEnum = pgEnum("document_status", [
  "uploaded",
  "processing",
  "pending_review",
  "indexing",
  "indexed",
  "failed",
]);

export const globalRoleEnum = pgEnum("global_role", [
  "system_admin",
  "user",
]);

export const programRoleEnum = pgEnum("program_role", [
  "department_head",
  "authorized_doctor",
]);

export const degreeLevelEnum = pgEnum("degree_level", [
  "bachelor",
  "master",
  "doctorate",
]);

// ==========================================
// DEPARTMENTS
// ==========================================

export const departments = pgTable("departments", {
  id: uuid("id").defaultRandom().primaryKey(),

  name: varchar("name", { length: 150 })
    .notNull(),

  code: varchar("code", { length: 20 })
    .notNull()
    .unique(),

  isActive: boolean("is_active")
    .default(true)
    .notNull(),

  createdAt: timestamp("created_at", {
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),
});

// ==========================================
// ACADEMIC PROGRAMS
// ==========================================

export const academicPrograms = pgTable(
  "academic_programs",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id),

    name: varchar("name", { length: 200 })
      .notNull(),

    degreeLevel: degreeLevelEnum("degree_level")
      .notNull(),

    code: varchar("code", { length: 30 }),

    isActive: boolean("is_active")
      .default(true)
      .notNull(),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("academic_program_department_code_unique")
      .on(table.departmentId, table.code),
  ]
);

// ==========================================
// USERS
// ==========================================

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),

  auth0Id: varchar("auth0_id", { length: 255 })
    .notNull()
    .unique(),

  email: varchar("email", { length: 255 })
    .notNull()
    .unique(),

  name: varchar("name", { length: 255 })
    .notNull(),

  globalRole: globalRoleEnum("global_role")
    .default("user")
    .notNull(),

  isActive: boolean("is_active")
    .default(true)
    .notNull(),

  createdAt: timestamp("created_at", {
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),
});

// ==========================================
// USER PROGRAMS
// ==========================================

export const userPrograms = pgTable(
  "user_programs",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    programId: uuid("program_id")
      .notNull()
      .references(() => academicPrograms.id, {
        onDelete: "cascade",
      }),

    role: programRoleEnum("role")
      .notNull(),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("user_program_unique")
      .on(table.userId, table.programId),
  ]
);

// ==========================================
// DOCUMENTS
// ==========================================

export const documents = pgTable("documents", {
  contentHash: text("content_hash"),
  metadata: jsonb("metadata").notNull().default({}),
  id: uuid("id").defaultRandom().primaryKey(),
  archiveId: uuid("archive_id").defaultRandom().notNull(),
  revision: integer("revision").default(1).notNull(),

  fileName: varchar("file_name", { length: 255 })
    .notNull(),

  fileType: varchar("file_type", { length: 100 })
    .notNull(),

  fileSize: bigint("file_size", { mode: "number" })
    .notNull(),

  storagePath: text("storage_path")
    .notNull(),

  status: documentStatusEnum("status")
    .default("uploaded")
    .notNull(),

  uploadedBy: uuid("uploaded_by")
    .notNull()
    .references(() => users.id),

  processingError: text("processing_error"),

  reviewedBy: uuid("reviewed_by").references(() => users.id),

  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),

  createdAt: timestamp("created_at", {
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),
}, table => [uniqueIndex("archive_revision").on(table.archiveId, table.revision)]);

export const archiveEvents = pgTable("archive_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  archiveId: uuid("archive_id").notNull(),
  documentId: uuid("document_id").notNull().references(() => documents.id),
  programId: uuid("program_id").notNull().references(() => academicPrograms.id),
  actorId: uuid("actor_id").notNull().references(() => users.id),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  withdrawn: boolean("withdrawn").notNull(),
  reason: text("reason"),
  step: integer("step").notNull(),
}, table => [uniqueIndex("archive_event_step").on(table.archiveId, table.programId, table.step)]);

// ==========================================
// DOCUMENT PROGRAMS
// ==========================================

export const documentPrograms = pgTable(
  "document_programs",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, {
        onDelete: "cascade",
      }),

    programId: uuid("program_id")
      .notNull()
      .references(() => academicPrograms.id, {
        onDelete: "cascade",
      }),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("document_program_unique")
      .on(table.documentId, table.programId),
  ]
);
