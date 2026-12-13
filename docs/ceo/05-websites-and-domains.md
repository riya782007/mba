# CEO — 05 Websites and Domains

Blythe Diva and Aggarwal already run two kinds of site from one app: a **retail shop** (`/shop`) and a **wholesale trade portal** (`trade.` subdomain: dealer sign-up and approval, wholesale rates, minimum order, quote requests, line sheet, signed share links). CEO offers both to any shop as an option (onboarding question 5, or Settings › Website).

## 1. Hosting choice (lowest cost that can automate domains)

**One multi-tenant Next.js storefront deployment on Vercel Pro**, routing by hostname to the shop (`org_id`) in middleware. Why:

- Vercel's Pro plan allows custom domains for multi-tenant platforms (soft limit 100,000 per project) with automatic SSL, and domains can be added, verified and removed through its REST API / SDK. Hobby is not allowed for commercial use.
- One deployment serves every shop, so adding a shop adds no hosting cost.
- AWS Amplify's new hosting (the one created on 6 Dec) requires Next.js ≥ 15.5 and has no proven multi-tenant domain API for us; Supabase does not host Next.js sites. Revisit only if Vercel costs grow.

Free address for every shop that turns the website on: `<shop-slug>.<ceo-domain>` (wildcard `*.<ceo-domain>`). Custom domain optional.

## 2. Connecting a shop's own domain (in the app)

Settings › Website › Domain:

1. Owner types `myshop.in` (and optionally `trade.myshop.in`).
2. CEO calls the Vercel domains API to add it to the storefront project and shows the **exact DNS records** to add (A/CNAME and the TXT verification record if Vercel asks for one), with copy buttons and screenshots for GoDaddy, Hostinger, BigRock, Namecheap.
3. A "Check now" button (and a background check every 10 minutes for 48 hours) calls the verify API and shows: Waiting for DNS · Verified · SSL issued · Live.
4. If it is not live after 48 hours, or the owner taps **"I need help"**, CEO opens a support ticket with the domain, the records it expects and what it currently sees, and shows "Our technician will call you". A Newvora admin page lists these tickets.

Never ask the shop for its registrar password. The shop adds the records itself or shares its screen with our technician.

## 3. What the site shows (port from Yogendra `app/(retail)`, `app/(trade)`)

- Retail: home, categories, product pages, search, cart, checkout (Razorpay on the **shop's own** Razorpay keys, entered by the owner in Settings), order tracking. Orders arrive in Website › Orders to **accept** before stock moves (Blythe Diva rule).
- Trade: dealer sign-up → owner approves → wholesale rates, minimum order value, quote requests, line sheet PDF, signed share links that show wholesale rates.
- Catalogue cache: **must not re-download the whole catalogue after every sale** (the 6 Dec Blythe Diva incident: ~3 GB/day). Cache per shop, refresh on catalogue edits immediately and on sales at most every 10 minutes; checkout checks stock live.

## 4. Out of scope for C14

Messaging-app order notifications (later plan), marketplace sync, per-shop custom code (would need one deployment per shop).
