alter table "user" add column "machine_user" integer default 0;
alter table "user" add column "machine_owner_id" text references "user" ("id") on delete set null;
alter table "user" add column "service_account_name" text;
alter table "user" add column "service_account_policy" text;
create unique index "user_service_account_name" on "user" ("service_account_name");
