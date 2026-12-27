-- BKMZ — jalankan seluruh file ini di Supabase SQL Editor.
create table if not exists majelis (
  id bigint generated always as identity primary key,
  owner_key text unique not null,
  name text not null, region text not null, address text default '',
  wirid_days jsonb default '[]', wirid_time text default '',
  description text default '', contact text default '',
  iqomah_minutes int default 10, running_text text default '', jumat_info text default '',
  latitude double precision, longitude double precision,
  pengurus jsonb default '[]',
  capacity_male int default 0, capacity_female int default 0,
  facilities jsonb default '[]', facility_note text default '',
  panorama_url text default '', photo_url text default '', photos jsonb default '[]',
  updated_at timestamptz default now());
create table if not exists agenda (
  id bigint generated always as identity primary key,
  kind text check (kind in ('itikaf','pelatihan')), title text not null,
  date text not null, time text default '', place text default '', description text default '');
create table if not exists ndy (id int primary key, title text not null, body text default '');
insert into ndy (id,title,body) values
 (1,'Bahagia mematuhi Allah Swt','Ingat mati dan setia pada kebenaran.'),
 (2,'Bersyukur, rendah hati dan sederhana','Mensyukuri nikmat Allah dengan hati yang rendah dan hidup yang sederhana.'),
 (3,'Patuh pemimpin dan taat peraturan','Taat kepada pemimpin dan menaati peraturan yang berlaku.'),
 (4,'Cinta ilmu dan suka diskusi','Gemar menuntut ilmu dan berdiskusi untuk menambah pemahaman.'),
 (5,'Suka membantu, melayani dan memudahkan orang lain','Hadir untuk membantu, melayani, dan memudahkan urusan sesama.'),
 (6,'Responsif, solutif dan tidak pemarah','Cepat tanggap, mencari jalan keluar, dan menjaga emosi.'),
 (7,'Pembersih, bersih diri dan bersih lingkungan','Menjaga kebersihan diri dan lingkungan sekitar.')
on conflict (id) do nothing;
alter table majelis enable row level security;
alter table agenda enable row level security;
alter table ndy enable row level security;
-- Akses publik sederhana (tanpa login). Untuk keamanan lebih ketat,
-- ganti policy tulis dengan Supabase Auth.
create policy "bkmz majelis semua" on majelis for all using (true) with check (true);
create policy "bkmz agenda semua" on agenda for all using (true) with check (true);
create policy "bkmz ndy semua" on ndy for all using (true) with check (true);
-- Bucket foto MZ (publik)
insert into storage.buckets (id,name,public) values ('mz-photos','mz-photos',true)
on conflict (id) do update set public = true;
create policy "bkmz foto baca" on storage.objects for select using (bucket_id='mz-photos');
create policy "bkmz foto unggah" on storage.objects for insert with check (bucket_id='mz-photos');
create policy "bkmz foto ubah" on storage.objects for update using (bucket_id='mz-photos');
create policy "bkmz foto hapus" on storage.objects for delete using (bucket_id='mz-photos');

create table if not exists sebaran (
  id bigint generated always as identity primary key,
  place text not null, note text default '');
alter table sebaran enable row level security;
create policy "bkmz sebaran semua" on sebaran for all using (true) with check (true);
