# CEO — 05 Websites and Domains

Blythe Diva and Aggarwal already run two kinds of site from one app: a **retail shop** (`/shop`) and a **wholesale trade portal** (`trade.` subdomain: dealer sign-up and approval, wholesale rates, minimum order, quote requests, line sheet, signed share links). CEO offers both to any shop as an option (onboarding question 5, or Settings › Website).

## 1. Hosting choice (lowest cost that can automate domains)

**One multi-tenant Next.js storefront deployment on Vercel Pro**, routing by hostname to the shop (`org_id`) in middleware. Why:

- Vercel's Pro plan allows custom domains for multi-tenant platforms (soft limit 100,000 per project) with automatic SSL, and domains can be added, verified and removed through its REST API / SDK. Hobby is not allowed for commercial use.
- One deployment serves every shop, so adding a shop adds no hosting cost.
- AWS Amplify's new hosting (the one created on 6 Dec) requires Next.js ≥ 15.5 and has no proven multi-tenant domain API for us; Supabase does not host Next.js sites. Revisit only if Vercel costs grow.

Free address for every shop: `<shop-slug>.newvora.in`. Custom domain optional. See section 5 for how this is automatic.

## 2. Connecting a shop's own domain (in the app)

Settings › Website › Domain:

1. Owner types `myshop.in` (and optionally `trade.myshop.in`).
2. CEO calls the Vercel domains API to add it to the storefront project and shows the **exact DNS records** to add (A/CNAME and the TXT verification record if Vercel asks for one), with copy buttons and screenshots for GoDaddy, Hostinger, BigRock, Namecheap.
3. A "Check now" button (and a background check, daily on Vercel Hobby and every 10 minutes on Pro, for 48 hours) calls the verify API and shows: Waiting for DNS · Verified · SSL issued · Live.
4. If it is not live after 48 hours, or the owner taps **"I need help"**, CEO opens a support ticket with the domain, the records it expects and what it currently sees, and shows "Our technician will call you". A Newvora admin page lists these tickets.

Never ask the shop for its registrar password. The shop adds the records itself or shares its screen with our technician.

## 3. What the site shows (port from Yogendra `app/(retail)`, `app/(trade)`)

- Retail: home, categories, product pages, search, cart, checkout (Razorpay on the **shop's own** Razorpay keys, entered by the owner in Settings), order tracking. Orders arrive in Website › Orders to **accept** before stock moves (Blythe Diva rule).
- Trade: dealer sign-up → owner approves → wholesale rates, minimum order value, quote requests, line sheet PDF, signed share links that show wholesale rates.
- Catalogue cache: **must not re-download the whole catalogue after every sale** (the 6 Dec Blythe Diva incident: ~3 GB/day). Cache per shop, refresh on catalogue edits immediately and on sales at most every 10 minutes; checkout checks stock live.

## 4. Out of scope for C14

Messaging-app order notifications (later plan), marketplace sync, per-shop custom code (would need one deployment per shop).

## 5. Automatic websites (Dec 2026)

Every new shop gets a website with no set-up step:

1. **Sign-up:** starting a shop creates its website at once, named after the shop, at `<shop-name>.newvora.in` (or `<shop-name>-<code>.newvora.in` when the name is taken). The 14-day trial includes `website_retail`, in preview mode (store visits; live Razorpay checkout and own domains unlock with the website plan).
2. **Address:** the API adds the address to the storefront Vercel project. Vercel issues the certificate itself, because one wildcard DNS record already points every `*.newvora.in` address at Vercel. If Vercel is down, the domain job retries every 10 minutes.
3. **Products:** `autoList` (on for automatic sites) shows every visible product on the shop website. A trader can still hide one product, or turn `autoList` off in Website › Settings.
4. **Address change:** a trader can change the free address. The new one is added and the old one stops working.
5. **Existing shops** with a website plan get their site the first time they open the Website page.
6. **Checks:** Vercel Cron calls `GET /v1/jobs/website-domains` daily (Hobby allows daily only). On Pro, change the schedule in `apps/api/vercel.json` to `*/10 * * * *`.

Why one record per shop and not a Vercel wildcard domain: a wildcard domain on Vercel needs the domain's nameservers moved to Vercel. newvora.in's DNS stays at GoDaddy, where its email records are.

### One-time set-up (the builder does this once)

| Where                      | What                                                                                                                                                                                                                                                      |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vercel                     | New project from this repo, root directory `apps/storefront`. Env: `API_ORIGIN` (the live API address) and `STOREFRONT_SERVICE_SECRET` (the same value as in mba-api).                                                                                    |
| GoDaddy DNS for newvora.in | CNAME record, name `*`, value `cname.vercel-dns.com`. Records that already exist (`@`, `www`, mail) keep working, because a named record wins over the wildcard.                                                                                          |
| mba-api env                | `STOREFRONT_BASE_DOMAIN=newvora.in` (set), `STOREFRONT_VERCEL_TEAM` (team id), `STOREFRONT_VERCEL_PROJECT` (the storefront project id), `STOREFRONT_VERCEL_TOKEN` (a Vercel access token for that team), `CRON_SECRET` (any random text, 32+ characters). |
| Vercel plan                | Hobby allows 50 addresses per project and is for non-commercial use. Move to Pro before about 45 shops, then switch the cron to every 10 minutes.                                                                                                         |
