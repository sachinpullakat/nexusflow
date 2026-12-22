create table if not exists runs(
 id text primary key, tenant text not null, idem text not null, body jsonb not null,
 priority bigint, due timestamptz, created timestamptz default now(), unique(tenant,idem));
create index if not exists queue on runs(priority desc,created) where due is not null;
create index if not exists history on runs(tenant,created desc);
create table if not exists workers(id text primary key, capacity int, busy int, seen timestamptz);
create table if not exists definitions(tenant text,name text,version bigint,body jsonb,primary key(tenant,name,version));
