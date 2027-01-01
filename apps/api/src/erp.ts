import { type ErpCommand, erpCommand, type StyleInput } from '@mba/contracts';
import {
  type createDatabase,
  type ScopedTransaction,
  writeAudit,
} from '@mba/db';
import { ErpError, parseGstin, skuPart as coreSkuPart } from '@mba/erp-core';
import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';
import { z } from 'zod';

import {
  ACCOUNT,
  type AccountDependencies,
  AccountGuard,
  type AccountRequest,
} from './account-routes';
import { fail } from './billing-book';
import { databaseToken } from './console';
import * as binRules from './erp-bins';
import * as books from './erp-books';
import * as briefRules from './erp-brief';
import * as channelRules from './erp-channels';
import * as connectionRules from './erp-connections';
import * as count from './erp-count';
import * as counters from './erp-counters';
import * as finance from './erp-finance';
import * as gst from './erp-gst';
import * as gstRates from './erp-gst-rates';
import * as guide from './erp-guide';
import * as itemImport from './erp-import';
import * as labels from './erp-labels';
import * as loyaltyPoints from './erp-loyalty';
import * as opening from './erp-opening';
import * as paymentLinkRules from './erp-payment-links';
import * as privacyRules from './erp-privacy';
import * as production from './erp-production';
import * as provisionRules from './erp-provision';
import * as reports from './erp-reports';
import * as retail from './erp-retail';
import * as sales from './erp-sales';
import * as salespeopleRules from './erp-salespeople';
import * as settle from './erp-settlements';
import * as shiprocketRules from './erp-shiprocket';
import { shopLinks } from './erp-shop-links';
import * as shoppers from './erp-shoppers';
import * as sis from './erp-sis';
import * as stock from './erp-stock';
import * as tdsReport from './erp-tds';
import * as todayRules from './erp-today';
import * as vendorPrices from './erp-vendor-prices';
import * as website from './erp-website';
import * as whatsappRules from './erp-whatsapp';
import * as whatsappInbox from './erp-whatsapp-inbox';
import * as whatsappSignup from './erp-whatsapp-signup';
import * as workspaceRules from './erp-workspace';
import { AccountProblem, ZodValidationPipe } from './errors';
import { assertFeature } from './plans';
import { platformId } from './shop';

// ERP Foundation (E0): Admin -> Organization (units, sites), numbering series,
// period locks and the style x size x colour item master.

const READS = new Set([
  'chats',
  'chatMessages',
  'workspace',
  'workspaceUnread',
  'view',
  'connections',
  'paymentLinks',
  'whatsappSent',
  'shipments',
  'channelSales',
  'dashboardBrief',
  'today',
  'labelCounters',
  'setupGuide',
  'shopLinks',
  'styles',
  'items',
  'lookup',
  'stock',
  'moves',
  'documents',
  'uninvoiced',
  'ledger',
  'trial',
  'promotions',
  'price',
  'findBill',
  'billPrint',
  'bills',
  'day',
  'customers',
  'priceLists',
  'salesDocs',
  'einvoice',
  'gstr1',
  'gstr3b',
  'recon2b',
  'tds',
  'openings',
  'stockCounts',
  'stockCountLines',
  'boms',
  'jobs',
  'report',
  'billLines',
  'purchaseBills',
  'brs',
  'voucher',
  'staff',
  'gstRates',
  'vendorPrices',
  'purchaseRates',
  'sisTerms',
  'sisSales',
  'franchiseSales',
  'costSheet',
  'restock',
  'alternates',
  'loyaltyProgram',
  'loyalty',
  'shoppers',
  'shopper',
  'counters',
  'counterSnapshot',
  'counterIssues',
  'settlements',
  'settlementMatch',
  'privacy',
  'breaches',
  'salespeople',
  'salespersonSales',
  'bins',
  'binStock',
  'binFind',
  'shopperRequests',
  'shopperExport',
]);
// Store security: cashiers (members) and managers run the counter; managers
// close the day; everything else is owner/admin.
const COUNTER = new Set([
  'bill',
  // Invoices are checked again inside: owner and admin only.
  'whatsappSend',
  'dayOpen',
  'pettyCash',
  'voucherSell',
  'shopperConsent',
  'counterClaim',
  // Shop staff answer customers' WhatsApp messages.
  'chatSeen',
  'chatReply',
]);
function mayWrite(role: string, action: string) {
  if (role === 'owner' || role === 'admin') return true;
  // Everyone in the shop uses the workspace; viewers only read it.
  if (action === 'workspaceSeen') return true;
  if (action === 'workspacePost' || action === 'workspaceTask')
    return role !== 'viewer';
  if (COUNTER.has(action)) return retail.POS_ROLES.has(role);
  if (
    action === 'dayClose' ||
    action === 'counterSave' ||
    action === 'shopperRequest' ||
    action === 'labelPrint' ||
    action === 'binMove'
  )
    return retail.MANAGERS.has(role);
  return false;
}
// Counter staff (managers and cashiers) read only what the counter and day
// screens need. Books, GST, TDS, purchase costs, reports and the staff list
// stay with back-office roles (owner, admin, accountant, viewer).
const COUNTER_READS = new Set([
  'chats',
  'chatMessages',
  'workspace',
  'workspaceUnread',
  'view',
  'styles',
  'items',
  'lookup',
  'stock',
  'price',
  'promotions',
  'findBill',
  'billPrint',
  'bills',
  'day',
  'customers',
  'voucher',
  'loyalty',
  'counters',
  'counterSnapshot',
  'counterIssues',
  'labelCounters',
  'salespeople',
  'bins',
  'binStock',
  'binFind',
  'whatsappSent',
]);
const PERSONAL_READS = new Set(['shoppers', 'shopper', 'shopperExport']);
function mayRead(role: string, action: string) {
  return (
    !retail.POS_ROLES.has(role) ||
    role === 'owner' ||
    role === 'admin' ||
    COUNTER_READS.has(action)
  );
}
const conflict = (code = 'VERSION_CONFLICT'): never => fail(code, 409);

type Ctx = { tx: ScopedTransaction; org: string; user: string; role: string };

async function rows<T extends Record<string, unknown>>(
  tx: ScopedTransaction,
  q: ReturnType<typeof sql>,
) {
  return (await tx.execute<T>(q)).rows as T[];
}

// SKU part from a size or colour: uppercase letters/digits only.
// Shared with the Excel import so both build the same SKUs.
export function skuPart(value: string, max: number) {
  try {
    return coreSkuPart(value, max);
  } catch (e) {
    if (e instanceof ErpError) fail(e.code);
    throw e;
  }
}

export function matrix(style: StyleInput) {
  if (!(style.wsp <= style.rsp && style.rsp <= style.mrp)) fail('PRICE_ORDER');
  const seen = new Set<string>();
  const cells: { size: string; colour: string; sku: string }[] = [];
  for (const size of style.sizes)
    for (const colour of style.colours) {
      const sku = `${style.code}-${skuPart(size, 6)}-${skuPart(colour, 8)}`;
      if (sku.length > 40) fail('SKU_TOO_LONG');
      if (seen.has(sku)) fail('DUPLICATE_SKU');
      seen.add(sku);
      cells.push({ size, colour, sku });
    }
  return cells;
}

async function view({ tx, role }: Ctx) {
  const units = await rows(
    tx,
    sql`select id,code,legal_name "legalName",gstin,gst_scheme "gstScheme",state_code "stateCode",address,city,pin,version from erp_org_unit order by code`,
  );
  const sites = await rows(
    tx,
    sql`select id,ou_id unit,code,name,kind,state_code "stateCode",city,active,policy,version from erp_site order by code`,
  );
  const series = await rows(
    tx,
    sql`select id,ou_id unit,doc_type "docType",fiscal_year "fiscalYear",prefix,width,next_no::int "nextNo" from erp_number_series order by fiscal_year desc,doc_type`,
  );
  const locks = await rows(
    tx,
    sql`select ou_id unit,module,locked_through::text "lockedThrough",version from erp_period_lock order by module`,
  );
  const count = await rows<{ n: number }>(
    tx,
    sql`select count(*)::int n from erp_style`,
  );
  const ctx = { tx, org: '', user: '', role: '' };
  const { vendors } = await stock.vendors(ctx);
  const { accounts } = await finance.accounts(ctx);
  const { notice, contact } = await privacyRules.privacySettings(ctx);
  return {
    privacy: { notice, contact },
    units,
    sites,
    series,
    locks,
    vendors,
    accounts,
    finance: accounts.length > 0,
    role,
    styles: count[0]?.n ?? 0,
  };
}

async function unit(c: Ctx, x: Extract<ErpCommand, { action: 'unit' }>) {
  let gstin: string | null = null,
    state = x.stateCode;
  if (x.gstin) {
    try {
      const parsed = parseGstin(x.gstin);
      gstin = parsed.gstin;
      state = parsed.state;
    } catch (e) {
      if (e instanceof ErpError) fail(e.code);
      throw e;
    }
    if (x.stateCode && x.stateCode !== state) fail('GSTIN_STATE_MISMATCH');
  }
  if (!state) fail('STATE_REQUIRED');
  // A regular taxpayer needs its GSTIN on every tax invoice.
  const scheme = x.gstScheme ?? (x.id ? undefined : gstin ? 'regular' : 'none');
  if (scheme === 'regular' && !gstin) fail('GSTIN_REQUIRED');
  if (!x.id) {
    const id = v7();
    await c.tx.execute(
      sql`insert into erp_org_unit(id,org_id,created_by,updated_by,code,legal_name,gstin,state_code,address,city,pin,gst_scheme)values(${id},${c.org},${c.user},${c.user},${x.code},${x.legalName},${gstin},${state},${x.address ?? null},${x.city ?? null},${x.pin ?? null},${scheme ?? 'regular'})`,
    );
    return { id };
  }
  const now = (
    await rows<{ code: string; gstin: string | null }>(
      c.tx,
      sql`select code,gstin from erp_org_unit where id=${x.id}`,
    )
  )[0];
  if (!now) fail('NOT_FOUND', 404);
  // Code and GSTIN are identities on issued documents; they never change.
  if (now.code !== x.code || now.gstin !== gstin) fail('IMMUTABLE_FIELD');
  const done = await c.tx.execute(
    sql`update erp_org_unit set legal_name=${x.legalName},address=${x.address ?? null},city=${x.city ?? null},pin=${x.pin ?? null},gst_scheme=coalesce(${scheme ?? null},gst_scheme),version=version+1,updated_at=now(),updated_by=${c.user} where id=${x.id} and version=${x.version ?? 0}`,
  );
  if (!done.rowCount) conflict();
  return { id: x.id };
}

async function site(c: Ctx, x: Extract<ErpCommand, { action: 'site' }>) {
  const policy = JSON.stringify(x.policy);
  if (!x.id) {
    const id = v7();
    await c.tx.execute(
      sql`insert into erp_site(id,org_id,created_by,updated_by,ou_id,code,name,kind,state_code,city,active,policy)values(${id},${c.org},${c.user},${c.user},${x.unit},${x.code},${x.name},${x.kind},${x.stateCode},${x.city ?? null},${x.active},${policy}::jsonb)`,
    );
    return { id };
  }
  const now = (
    await rows<{ unit: string; code: string; stateCode: string }>(
      c.tx,
      sql`select ou_id unit,code,state_code "stateCode" from erp_site where id=${x.id}`,
    )
  )[0];
  if (!now) fail('NOT_FOUND', 404);
  if (
    now.unit !== x.unit ||
    now.code !== x.code ||
    now.stateCode !== x.stateCode
  )
    fail('IMMUTABLE_FIELD');
  const done = await c.tx.execute(
    sql`update erp_site set name=${x.name},kind=${x.kind},city=${x.city ?? null},active=${x.active},policy=${policy}::jsonb,version=version+1,updated_at=now(),updated_by=${c.user} where id=${x.id} and version=${x.version ?? 0}`,
  );
  if (!done.rowCount) conflict();
  return { id: x.id };
}

async function series(c: Ctx, x: Extract<ErpCommand, { action: 'series' }>) {
  if (x.prefix.length + x.width > 16) fail('DOCUMENT_NUMBER_TOO_LONG');
  if (String(x.startAt).length > x.width) fail('START_EXCEEDS_WIDTH');
  const [from, to] = x.fiscalYear.split('-').map(Number) as [number, number];
  if ((from + 1) % 100 !== to) fail('INVALID_FISCAL_YEAR');
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_number_series(id,org_id,created_by,updated_by,ou_id,doc_type,fiscal_year,prefix,width,next_no)values(${id},${c.org},${c.user},${c.user},${x.unit},${x.docType},${x.fiscalYear},${x.prefix},${x.width},${x.startAt})`,
  );
  return { id };
}

async function lock(c: Ctx, x: Extract<ErpCommand, { action: 'lock' }>) {
  const now = (
    await rows<{ through: string; version: number }>(
      c.tx,
      sql`select locked_through::text through,version from erp_period_lock where ou_id=${x.unit} and module=${x.module} for update`,
    )
  )[0];
  // Re-opening a closed period is an owner decision (maker-checker on history).
  if (now && x.lockedThrough < now.through && c.role !== 'owner')
    fail('OWNER_ONLY_UNLOCK', 403);
  if (!now)
    await c.tx.execute(
      sql`insert into erp_period_lock(id,org_id,created_by,updated_by,ou_id,module,locked_through)values(${v7()},${c.org},${c.user},${c.user},${x.unit},${x.module},${x.lockedThrough})`,
    );
  else
    await c.tx.execute(
      sql`update erp_period_lock set locked_through=${x.lockedThrough},version=version+1,updated_at=now(),updated_by=${c.user} where ou_id=${x.unit} and module=${x.module}`,
    );
  return { unit: x.unit, module: x.module, lockedThrough: x.lockedThrough };
}

async function style(c: Ctx, s: StyleInput) {
  const cells = matrix(s);
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_style(id,org_id,created_by,updated_by,code,name,hsn,uom,department,category,brand)values(${id},${c.org},${c.user},${c.user},${s.code},${s.name},${s.hsn},${s.uom},${s.department ?? null},${s.category ?? null},${s.brand ?? null})`,
  );
  const values = cells.map(
    (cell) =>
      sql`(${v7()},${c.org},${c.user},${c.user},${id},${cell.size},${cell.colour},${cell.sku},${s.mrp},${s.rsp},${s.wsp})`,
  );
  await c.tx.execute(
    sql`insert into erp_item(id,org_id,created_by,updated_by,style_id,size,colour,sku,mrp,rsp,wsp)values${sql.join(values, sql`,`)}`,
  );
  return { id, items: cells.length };
}

async function run(c: Ctx, x: ErpCommand) {
  switch (x.action) {
    case 'view':
      return view(c);
    case 'unit':
      return unit(c, x);
    case 'site':
      return site(c, x);
    case 'series':
      return series(c, x);
    case 'lock':
      return lock(c, x);
    case 'style':
      return style(c, x.style);
    case 'importItems':
      return itemImport.importItems(c, x);
    case 'catalogueImport':
      return itemImport.catalogueImport(c, x);
    case 'websitePublish':
      return website.websitePublish(c, x);
    case 'labelCounters':
      return labels.labelCounters(c);
    case 'shopLinks':
      return shopLinks(c);
    case 'setupGuide':
      return guide.setupProgress(c);
    case 'labelPrint':
      return labels.labelPrint(c, x);
    case 'openingStock':
      return opening.openingStock(c, x);
    case 'openings':
      return opening.openings(c);
    case 'stockCount':
      return count.stockCount(c, x);
    case 'stockCounts':
      return count.stockCounts(c, x);
    case 'stockCountLines':
      return count.stockCountLines(c, x);
    case 'sisTerm':
      return sis.sisTerm(c, x);
    case 'sisTerms':
      return sis.sisTerms(c, x);
    case 'sisSale':
      return sis.sisSale(c, x);
    case 'sisSales':
      return sis.sisSales(c, x);
    case 'franchiseSale':
      return sis.franchiseSale(c, x);
    case 'franchiseSales':
      return sis.franchiseSales(c, x);
    case 'styles':
      return stock.searchStyles(c, x);
    case 'financeSetup':
      return finance.setup(c);
    case 'account':
      return finance.account(c, x);
    case 'uninvoiced':
      return finance.uninvoiced(c, x);
    case 'invoice':
      return finance.invoice(c, x);
    case 'payment':
      return finance.payment(c, x);
    case 'journal':
      return finance.manual(c, x);
    case 'reverse':
      return finance.reverse(c, x);
    case 'ledger':
      return finance.ledger(c, x);
    case 'trial':
      return finance.trial(c, x);
    case 'shoppers':
      return shoppers.shoppers(c, x);
    case 'shopper':
      return shoppers.shopper(c, x);
    case 'shopperConsent':
      return shoppers.shopperConsent(c, x);
    case 'shopperErase':
      return shoppers.shopperErase(c, x);
    case 'counters':
      return counters.counters(c, x);
    case 'counterSave':
      return counters.counterSave(c, x);
    case 'counterClaim':
      return counters.counterClaim(c, x);
    case 'counterSnapshot':
      return counters.counterSnapshot(c, x);
    case 'counterIssues':
      return counters.counterIssues(c, x);
    case 'settlementSave':
      return settle.settlementSave(c, x);
    case 'settlements':
      return settle.settlements(c, x);
    case 'settlementMatch':
      return settle.settlementMatch(c, x);
    case 'settlementCancel':
      return settle.settlementCancel(c, x);
    case 'privacy':
      return privacyRules.privacy(c);
    case 'privacySave':
      return privacyRules.privacySave(c, x);
    case 'breaches':
      return privacyRules.breaches(c, x);
    case 'salespeople':
      return salespeopleRules.salespeople(c, x);
    case 'salesperson':
      return salespeopleRules.salesperson(c, x);
    case 'salespersonSales':
      return salespeopleRules.salespersonSales(c, x);
    case 'bins':
      return binRules.bins(c, x);
    case 'bin':
      return binRules.bin(c, x);
    case 'binMove':
      return binRules.binMove(c, x);
    case 'binStock':
      return binRules.binStock(c, x);
    case 'binFind':
      return binRules.binFind(c, x);
    case 'connections':
      return {
        ...(await connectionRules.connections(c)),
        whatsappSignup: whatsappSignup.signupConfig(),
      };
    case 'whatsappConnect':
      return whatsappSignup.whatsappConnect(c, x);
    case 'chats':
      return whatsappInbox.chats(c);
    case 'chatMessages':
      return whatsappInbox.chatMessages(c, x);
    case 'chatSeen':
      return whatsappInbox.chatSeen(c, x);
    case 'chatReply':
      return whatsappInbox.chatReply(c, x);
    case 'connectionSave':
      return connectionRules.connectionSave(c, x);
    case 'connectionTest':
      return connectionRules.connectionTest(c, x);
    case 'connectionRemove':
      return connectionRules.connectionRemove(c, x);
    case 'paymentLink':
      return paymentLinkRules.paymentLink(c, x);
    case 'paymentLinks':
      return paymentLinkRules.paymentLinks(c, x);
    case 'paymentLinkCheck':
      return paymentLinkRules.paymentLinkCheck(c, x);
    case 'paymentLinkCancel':
      return paymentLinkRules.paymentLinkCancel(c, x);
    case 'whatsappSend':
      return whatsappRules.whatsappSend(c, x);
    case 'whatsappSent':
      return whatsappRules.whatsappSent(c, x);
    case 'shipmentBook':
      return shiprocketRules.shipmentBook(c, x);
    case 'shipments':
      return shiprocketRules.shipments(c, x);
    case 'shipmentTrack':
      return shiprocketRules.shipmentTrack(c, x);
    case 'shipmentLabel':
      return shiprocketRules.shipmentLabel(c, x);
    case 'shipmentCancel':
      return shiprocketRules.shipmentCancel(c, x);
    case 'channel':
      return channelRules.channel(c, x);
    case 'channelSales':
      return channelRules.channelSales(c, x);
    case 'channelRetry':
      return channelRules.channelRetry(c, x);
    case 'workspace':
      return workspaceRules.workspace(c, x);
    case 'workspacePost':
      return workspaceRules.workspacePost(c, x);
    case 'workspaceTask':
      return workspaceRules.workspaceTask(c, x);
    case 'workspaceUnread':
      return workspaceRules.workspaceUnread(c);
    case 'workspaceSeen':
      return workspaceRules.workspaceSeen(c);
    case 'dashboardBrief':
      return briefRules.dashboardBrief(c, x);
    case 'today':
      return todayRules.today(c, x);
    case 'provision':
      return provisionRules.provision(c);
    case 'breach':
      return privacyRules.breach(c, x);
    case 'breachUpdate':
      return privacyRules.breachUpdate(c, x);
    case 'shopperRequest':
      return privacyRules.shopperRequest(c, x);
    case 'shopperRequestClose':
      return privacyRules.shopperRequestClose(c, x);
    case 'shopperRequests':
      return privacyRules.shopperRequests(c, x);
    case 'shopperExport':
      return privacyRules.shopperExport(c, x);
    case 'shopperRetention':
      return privacyRules.shopperRetention(c, x);
    case 'loyaltyRule':
      return loyaltyPoints.loyaltyRule(c, x);
    case 'loyaltyProgram':
      return loyaltyPoints.loyaltyProgram(c);
    case 'loyalty':
      return loyaltyPoints.loyalty(c, x);
    case 'loyaltyExpire':
      return loyaltyPoints.loyaltyExpire(c, x);
    case 'voucherSell':
      return retail.voucherSell(c, x);
    case 'voucher':
      return retail.voucher(c, x);
    case 'staff':
      return retail.staff(c);
    case 'siteAccess':
      return retail.siteAccess(c, x);
    case 'report':
      return reports.report(c, x);
    case 'purchaseReturn':
      return books.purchaseReturn(c, x);
    case 'billLines':
      return books.billLines(c, x);
    case 'purchaseBills':
      return books.purchaseBills(c);
    case 'bankImport':
      return books.bankImport(c, x);
    case 'bankAutoMatch':
      return books.bankAutoMatch(c, x);
    case 'bankMatch':
      return books.bankMatch(c, x);
    case 'bankUnmatch':
      return books.bankUnmatch(c, x);
    case 'bankBook':
      return books.bankBook(c, x);
    case 'brs':
      return books.brs(c, x);
    case 'yearClose':
      return books.yearClose(c, x);
    case 'bom':
      return production.bom(c, x);
    case 'boms':
      return production.boms(c);
    case 'restock':
      return reports.restock(c, x);
    case 'costSheet':
      return production.costSheet(c, x);
    case 'jobOrder':
      return production.jobOrder(c, x);
    case 'jobIssue':
      return production.jobIssue(c, x);
    case 'jobReceive':
      return production.jobReceive(c, x);
    case 'jobReturn':
      return production.jobReturn(c, x);
    case 'jobCancel':
      return production.jobCancel(c, x);
    case 'jobClose':
      return production.jobClose(c, x);
    case 'jobs':
      return production.jobs(c);
    case 'gstr1':
      return gst.gstr1(c, x);
    case 'gstr3b':
      return gst.gstr3b(c, x);
    case 'tds':
      return tdsReport.tds(c, x);
    case 'recon2b':
      return gst.recon2b(c, x);
    case 'customer':
      return sales.customer(c, x);
    case 'customers':
      return sales.customers(c, x);
    case 'priceList':
      return sales.priceList(c, x);
    case 'priceLists':
      return sales.priceLists(c);
    case 'so':
      return sales.so(c, x);
    case 'soRelease':
      return sales.soRelease(c, x);
    case 'soCancel':
      return sales.soCancel(c, x);
    case 'challan':
      return sales.challan(c, x);
    case 'salesInvoice':
      return sales.salesInvoice(c, x);
    case 'serviceInvoice':
      return sales.serviceInvoice(c, x);
    case 'receipt':
      return sales.receipt(c, x);
    case 'salesReturn':
      return sales.salesReturn(c, x);
    case 'salesDocs':
      return sales.salesDocs(c, x);
    case 'einvoice':
      return sales.einvoice(c, x);
    case 'promotion':
      return retail.promotion(c, x);
    case 'promotions':
      return retail.promotions(c);
    case 'price':
      return retail.price(c, x);
    case 'bill':
      return retail.bill(c, x);
    case 'findBill':
      return retail.findBill(c, x);
    case 'billPrint':
      return retail.billPrint(c, x);
    case 'bills':
      return retail.bills(c, x);
    case 'dayOpen':
      return retail.dayOpen(c, x);
    case 'pettyCash':
      return retail.pettyCash(c, x);
    case 'dayClose':
      return retail.dayClose(c, x);
    case 'day':
      return retail.dayReport(c, x);
    case 'vendor':
      return stock.vendor(c, x);
    case 'gstRate':
      return gstRates.gstRate(c, x);
    case 'gstRates':
      return gstRates.gstRates(c);
    case 'vendorPrice':
      return vendorPrices.vendorPrice(c, x);
    case 'vendorPrices':
      return vendorPrices.vendorPrices(c, x);
    case 'purchaseRates':
      return vendorPrices.purchaseRates(c, x);
    case 'po':
      return stock.po(c, x);
    case 'approve':
      return stock.approve(c, x);
    case 'cancel':
      return stock.cancel(c, x);
    case 'grc':
      return stock.grc(c, x);
    case 'send':
      return stock.send(c, x);
    case 'receive':
      return stock.receiveTransfer(c, x);
    case 'alternates':
      return stock.alternates(c, x);
    case 'lookup':
      return stock.lookup(c, x);
    case 'stock':
      return stock.stock(c, x);
    case 'moves':
      return stock.moves(c, x);
    case 'documents':
      return stock.documents(c, x);
    case 'items':
      return {
        items: await rows(
          c.tx,
          sql`select id,size,colour,sku,barcode,mrp::int mrp,rsp::int rsp,wsp::int wsp,active from erp_item where style_id=${x.style} order by size,colour`,
        ),
      };
  }
}

@Controller('me/erp')
@UseGuards(AccountGuard)
export class Erp {
  constructor(
    @Inject(databaseToken)
    private readonly db: ReturnType<typeof createDatabase>,
    @Inject(ACCOUNT) private readonly auth: AccountDependencies,
  ) {}

  @Post(':org')
  @HttpCode(200)
  async submit(
    @Req() req: AccountRequest,
    @Param('org', new ZodValidationPipe(z.uuid())) org: string,
    @Body(new ZodValidationPipe(erpCommand)) x: ErpCommand,
  ) {
    const user = (await this.auth.accounts.get(req.principal.identity.sub)).id;
    if (platformId().toLowerCase() === org.toLowerCase())
      return fail('FORBIDDEN', 403);
    try {
      const response = await this.db.withTenant(
        { userId: user, orgId: org },
        async (tx) => {
          const role = (
            await rows<{ role: string }>(
              tx,
              sql`select m.role from organization o join org_member m on m.org_id=o.id where o.id=${org} and m.user_id=${user} and o.deleted_at is null`,
            )
          )[0]?.role;
          if (!role) return fail('FORBIDDEN', 403);
          await assertFeature(tx, 'erp');
          // An import dry run writes nothing but is still owner/admin only.
          const dryRun =
            (x.action === 'importItems' ||
              x.action === 'catalogueImport' ||
              x.action === 'websitePublish' ||
              x.action === 'openingStock' ||
              x.action === 'stockCount' ||
              x.action === 'sisSale' ||
              x.action === 'franchiseSale') &&
            x.dryRun;
          const write = !READS.has(x.action) && !dryRun;
          if ((write || dryRun) && !mayWrite(role, x.action))
            return fail('FORBIDDEN', 403);
          if (!write && !mayRead(role, x.action)) return fail('FORBIDDEN', 403);
          const ctx = { tx, org, user, role };
          const result = await run(ctx, x);
          // Stock documents post their journals in the same transaction once
          // finance is switched on (a no-op before that).
          if (write) await finance.drain(ctx);
          // Items linked to the website show ERP stock there.
          if (write && x.action !== 'websitePublish')
            await website.syncWebsiteStock(ctx);
          // Reading shoppers' personal data is logged too (DPDP Rules keep
          // processing logs for a year); the number itself is not logged.
          if (write || PERSONAL_READS.has(x.action))
            await writeAudit(tx, {
              orgId: org,
              actorType: 'user',
              actorUserId: user,
              action: (write ? 'erp.' : 'erp.read.') + x.action,
              targetType: 'erp',
              targetId: (result as { id?: string }).id ?? org,
              summary: { action: x.action },
              requestId: req.id,
            });
          return result;
        },
      );
      if (response instanceof briefRules.PendingBrief)
        return await response.finish((fn) =>
          this.db.withTenant({ userId: user, orgId: org }, fn),
        );
      return response;
    } catch (e) {
      if (e instanceof AccountProblem) throw e;
      const cause = e instanceof Error ? e.cause : null;
      if (cause instanceof Error && 'code' in cause) {
        if (cause.code === '42501') return fail('FORBIDDEN', 403);
        if (cause.code === '23505') return conflict('DUPLICATE');
        if (cause.code === '23503') return fail('INVALID_REFERENCE');
        if (cause.code === '23514')
          return fail(
            cause.message === 'SITE_STATE_MISMATCH'
              ? 'SITE_STATE_MISMATCH'
              : 'INVALID_VALUE',
          );
      }
      throw e;
    }
  }
}
