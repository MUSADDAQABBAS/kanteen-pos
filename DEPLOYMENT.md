# Deploying CampusMart on a fresh Ubuntu server

These steps take a new Ubuntu 24.04 LTS server to a running system with HTTPS, nightly backups and a
tested restore. Budget about 30 minutes. You need:

- a server with 2 CPUs, 4 GB RAM and 40 GB disk (enough for several outlets and years of sales);
- a domain name (for example `pos.example.com`) whose **A record points at the server's IP address**;
- ports **80 and 443** open to the internet (Caddy needs both to get the HTTPS certificate).

Commands are run as a user with `sudo`.

## 1. Install Docker

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
  https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
sudo usermod -aG docker "$USER"   # log out and back in after this
```

Basic firewall:

```bash
sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw --force enable
```

## 2. Get the code and configure it

```bash
sudo mkdir -p /opt/campusmart && sudo chown "$USER" /opt/campusmart
git clone <your repository URL> /opt/campusmart
cd /opt/campusmart
cp .env.example .env
chmod 600 .env
```

Edit `.env` (`nano .env`) and set at least:

| Setting | Value |
|---|---|
| `DJANGO_SECRET_KEY` | output of `python3 -c "import secrets;print(secrets.token_urlsafe(50))"` |
| `POSTGRES_PASSWORD` | a long random password (`openssl rand -base64 24`) |
| `DOMAIN` | your domain, e.g. `pos.example.com` |
| `ACME_EMAIL` | an address for certificate expiry notices (optional) |
| `BACKUP_REMOTE` and the `RCLONE_CONFIG_OFFSITE_*` lines | the off-server backup copy (step 6) |

Leave `HTTP_PORT=80`, `HTTPS_PORT=443` and `PUBLIC_PORT_SUFFIX` empty. The production compose file
sets `ENVIRONMENT=production`, secure cookies and the allowed host for you.

## 3. Start it

```bash
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps          # all services "Up", backend "healthy"
curl https://pos.example.com/api/health/               # {"status":"ok",...}
```

The first start builds the images (a few minutes), applies the database migrations and obtains the
HTTPS certificate automatically. Caddy renews it on its own.

## 4. Create the owner account

```bash
docker compose -f docker-compose.prod.yml exec backend python manage.py create_owner
```

It asks for a username and password (never stored in files). Sign in at `https://pos.example.com`,
then in **Settings**: business details and receipt text, outlets, a terminal per counter, and staff
accounts. Managers set their approval PIN under **My account**.

`seed_demo` and `e2e_setup` refuse to run in production, so demo data can never reach the live system.

## 5. Set up each counter PC

1. Use Google Chrome or Microsoft Edge. Open `https://pos.example.com` and sign in.
2. On the first visit to the **Sale screen**, choose which counter (terminal) this PC is. This is remembered.
3. Plug in the USB barcode scanner (keyboard mode, Enter suffix, which is the factory default for most scanners).
   Scan something on the sale screen; the item should appear at once. If scans arrive as typed text,
   raise **Settings → Sale screen → Scanner key interval** (try 50).
4. Install the app (address bar → *Install CampusMart*) so it opens full screen and starts offline.

### Silent receipt printing (no print dialog)

Receipts are 80 mm and print through the browser. To print without the dialog, start Chrome in kiosk
printing mode with the receipt printer set as the **Windows default printer**:

```
"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing --app=https://pos.example.com/pos
```

Put that in a desktop shortcut (Properties → Target) and in the Startup folder. In the printer's driver
settings choose paper 80 mm × receipt length (or "Roll paper 80 × 297 mm") and margins 0. If the printer
has a cash drawer port, set "Open cash drawer: before/after printing" in the driver; printing a receipt
then opens the drawer. All printing goes through one interface (`frontend/src/pos/printer.ts`), so direct
ESC/POS printing can replace this later without touching the sale screen.

## 6. Backups

A full database backup runs every night at 02:30 (Pakistan time) to `/opt/campusmart/backups`.
Each backup is checked right after it is written. Local copies older than `BACKUP_KEEP_DAYS` (30) are
deleted. A failed backup creates an urgent alert in the app.

**Off-server copy (strongly recommended).** Backups on the same disk do not survive a disk failure. The
backend image includes `rclone`; configure a remote entirely in `.env`. Example for any S3-compatible
storage (Backblaze B2, Wasabi, Cloudflare R2, AWS S3):

```
BACKUP_REMOTE=offsite:campusmart-backups
RCLONE_CONFIG_OFFSITE_TYPE=s3
RCLONE_CONFIG_OFFSITE_PROVIDER=Other
RCLONE_CONFIG_OFFSITE_ENDPOINT=https://s3.eu-central-003.backblazeb2.com
RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID=...
RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY=...
```

Apply and test:

```bash
docker compose -f docker-compose.prod.yml up -d                         # reload .env
docker compose -f docker-compose.prod.yml exec backend python manage.py backup_now
docker compose -f docker-compose.prod.yml exec backend rclone ls offsite:campusmart-backups
```

### Test the restore (do this now, then monthly)

```bash
docker compose -f docker-compose.prod.yml exec backend sh /app/scripts/test_restore.sh
```

It restores the latest backup into a scratch database, compares row counts with the live database,
runs the stock check on the copy, drops it, and prints `RESTORE TEST PASSED`. It does not touch live data.

### Restore for real (after data loss)

```bash
cd /opt/campusmart
docker compose -f docker-compose.prod.yml stop web worker beat           # stop sales coming in
# If the server is new, fetch the off-site copy first:
docker compose -f docker-compose.prod.yml exec backend rclone copy offsite:campusmart-backups /backups
docker compose -f docker-compose.prod.yml exec backend sh /app/scripts/restore.sh latest
#   (or a specific file: ... restore.sh /backups/campusmart-20261217-023000.dump)
docker compose -f docker-compose.prod.yml up -d
```

Counters that were offline keep their unsynced sales and send them when they reconnect. Sales the server
cannot place (for example because the restore went back before their shift was opened) appear under
**Sales to review**.

Uploaded files (logo, product pictures, expense receipts) live in the `media` Docker volume. Copy them
off-server too, for example weekly:
`docker run --rm -v campusmart_media:/m -v /opt/campusmart/backups:/b alpine tar czf /b/media-$(date +%F).tgz -C /m .`

## 7. Updates

```bash
cd /opt/campusmart
docker compose -f docker-compose.prod.yml exec backend python manage.py backup_now   # safety copy
git pull
docker compose -f docker-compose.prod.yml up -d --build                              # migrations run on start
docker compose -f docker-compose.prod.yml ps
```

Update outside trading hours. Counter PCs pick up the new version on their next quiet moment; a counter
that is mid-sale keeps working on the old version until then. Sales are never lost during an update
because each counter stores them until the server confirms them.

## 8. Day-to-day operations

| Task | Command |
|---|---|
| Logs (structured JSON) | `docker compose -f docker-compose.prod.yml logs -f backend` |
| Health | `curl https://pos.example.com/api/health/` (returns 503 if the database or cache is down) |
| Check stock ledger | `docker compose -f docker-compose.prod.yml exec backend python manage.py verify_stock` |
| Another owner | `docker compose -f docker-compose.prod.yml exec backend python manage.py create_owner` |
| Disk space | `docker system df`, `du -sh /opt/campusmart/backups` |

HSTS is sent with a one-year lifetime. Adding the domain to the browsers' HSTS preload list is optional
and hard to undo, so it is left to the domain owner.
