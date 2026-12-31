alter table "user" add column "machine_user" integer default 0;
alter table "user" add column "machine_owner_id" text references "user" ("id") on delete set null;
alter table "user" add column "service_account_name" text;
alter table "user" add column "service_account_policy" text;
create unique index "user_service_account_name" on "user" ("service_account_name");
create table "service_account_client" (
  "id" text primary key not null,
  "client_id" text not null unique,
  "client_record_id" text not null,
  "user_id" text not null references "user" ("id") on delete cascade,
  "bound_at" date not null
);
