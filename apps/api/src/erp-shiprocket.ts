import { type ErpCommand } from '@mba/contracts';
import { sql } from 'drizzle-orm';
import { v7 } from 'uuid';

import { fail } from './billing-book';
import { credentialsFor } from './erp-connections';
import { type Ctx, rows } from './erp-stock';

// Shipments: a delivery challan booked with Shiprocket under the shop's own
// account, with the keys saved under Connections. Booking makes the order,
// asks Shiprocket for a courier (the shop's Shiprocket wallet pays for it)
// and requests a pickup. The ERP keeps the numbers and the last tracking
// status; the label opens from Shiprocket.

type Cmd<A extends ErpCommand['action']> = Extract<ErpCommand, { action: A }>;
type Status = 'booked' | 'in_transit' | 'delivered' | 'returned' | 'cancelled';

const API = 'https://apiv2.shiprocket.in/v1/external';

// GST state codes to the names Shiprocket expects.
const STATES: Record<string, string> = {
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
};

type Reply = Record<string, unknown> | null;

async function call(
  path: string,
  init: RequestInit & { token?: string },
): Promise<{ status: number; body: Reply }> {
  try {
    const r = await fetch(API + path, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
      headers: {
        'content-type': 'application/json',
        ...(init.token ? { authorization: 'Bearer ' + init.token } : {}),
      },
    });
    return {
      status: r.status,
      body: (await r.json().catch(() => null)) as Reply,
    };
  } catch {
    /* Never pass upstream errors or credentials on. */
    return { status: 0, body: null };
  }
}

// Shiprocket explains a refusal in words; turn the ones the owner can fix
// into codes, and never pass the words themselves on.
function problemOf(r: { status: number; body: Reply }) {
  if (r.status === 0) return 'SHIPROCKET_UNREACHABLE';
  if (r.status === 401 || r.status === 403) return 'SHIPROCKET_KEYS_REFUSED';
  const text = JSON.stringify(r.body ?? {}).toLowerCase();
  if (text.includes('pickup location')) return 'PICKUP_LOCATION_UNKNOWN';
  if (/wallet|balance|recharge/.test(text)) return 'WALLET_LOW';
  if (/serviceab|courier not available|no courier/.test(text))
    return 'NOT_SERVICEABLE';
  return 'SHIPROCKET_REFUSED';
}

async function session(c: Ctx) {
  const k = await credentialsFor(c, 'shiprocket');
  if (!k) return fail('SHIPROCKET_NOT_CONNECTED', 409);
  // https://apidocs.shiprocket.in/ : Authentication > Login
  const r = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: k.email, password: k.password }),
  });
  const token = r.body?.token;
  if (r.status < 200 || r.status >= 300 || typeof token !== 'string')
    return fail(
      r.status === 0 ? 'SHIPROCKET_UNREACHABLE' : 'SHIPROCKET_KEYS_REFUSED',
      r.status === 0 ? 502 : 409,
    );
  return { token, pickup: k.pickupLocation ?? 'Primary' };
}

type Challan = {
  docNo: string;
  date: string;
  name: string;
  phone: string | null;
  address: string | null;
  city: string | null;
  pin: string | null;
  state: string;
};

export type Shipment = {
  id: string;
  awb: string | null;
  courier: string | null;
  status: Status;
  tracking: string | null;
  cod: boolean;
  createdAt: string;
};

const LIST = sql`select id,awb,courier,status,tracking,cod,created_at::text "createdAt" from erp_shipment`;

export async function shipments(c: Ctx, x: Cmd<'shipments'>) {
  return {
    shipments: await rows<Shipment>(
      c.tx,
      sql`${LIST} where challan_id=${x.challan} order by created_at desc`,
    ),
  };
}

async function assignAwb(token: string, shipmentId: string) {
  // https://apidocs.shiprocket.in/ : Couriers > Generate AWB
  const r = await call('/courier/assign/awb', {
    method: 'POST',
    token,
    body: JSON.stringify({ shipment_id: Number(shipmentId) }),
  });
  const data = (r.body?.response as { data?: Record<string, unknown> })?.data;
  const awb = data?.awb_code;
  const courier = data?.courier_name;
  if (
    r.status >= 200 &&
    r.status < 300 &&
    typeof awb === 'string' &&
    /^[A-Za-z0-9-]{4,40}$/.test(awb)
  ) {
    // https://apidocs.shiprocket.in/ : Couriers > Request for Shipment Pickup
    await call('/courier/generate/pickup', {
      method: 'POST',
      token,
      body: JSON.stringify({ shipment_id: [Number(shipmentId)] }),
    });
    return {
      awb,
      courier: typeof courier === 'string' ? courier.slice(0, 80) : null,
      problem: null,
    };
  }
  return { awb: null, courier: null, problem: problemOf(r) };
}

export async function shipmentBook(c: Ctx, x: Cmd<'shipmentBook'>) {
  const ch = (
    await rows<Challan>(
      c.tx,
      sql`select d.doc_no "docNo",d.doc_date::text date,k.name,k.phone,k.address,k.city,k.pin,k.state_code state
        from erp_challan d join erp_customer k on k.id=d.customer_id where d.id=${x.challan}`,
    )
  )[0];
  if (!ch) return fail('CHALLAN_NOT_FOUND', 404);
  if (!ch.phone) fail('NO_PHONE');
  if (!ch.address || !ch.city || !ch.pin) fail('ADDRESS_MISSING');
  const state = STATES[ch.state];
  if (!state) fail('STATE_NOT_SHIPPABLE');
  const live = await rows<{ id: string }>(
    c.tx,
    sql`select id from erp_shipment where challan_id=${x.challan} and status<>'cancelled'`,
  );
  if (live.length) fail('SHIPMENT_EXISTS', 409);
  const lines = await rows<{
    sku: string;
    name: string;
    qty: string;
    rate: string;
    bp: number;
  }>(
    c.tx,
    sql`select i.sku,s.name||' '||i.size||' / '||i.colour name,l.qty::text qty,o.rate::text rate,o.discount_bp bp
      from erp_challan_line l join erp_so_line o on o.id=l.so_line_id
      join erp_item i on i.id=l.item_id join erp_style s on s.id=i.style_id
      where l.challan_id=${x.challan} order by l.line_no`,
  );
  const items = lines.map((l) => {
    const units = Math.max(1, Math.round(Number(l.qty) / 1000));
    const price = Math.round((Number(l.rate) * (10000 - l.bp)) / 10000) / 100;
    return {
      name: l.name.slice(0, 100),
      sku: l.sku,
      units,
      selling_price: price,
    };
  });
  const subTotal =
    Math.round(items.reduce((t, i) => t + i.units * i.selling_price, 0) * 100) /
    100;
  const earlier =
    (
      await rows<{ n: number }>(
        c.tx,
        sql`select count(*)::int n from erp_shipment where challan_id=${x.challan}`,
      )
    )[0]?.n ?? 0;
  const s = await session(c);
  // https://apidocs.shiprocket.in/ : Orders > Create Custom Order
  const made = await call('/orders/create/adhoc', {
    method: 'POST',
    token: s.token,
    body: JSON.stringify({
      order_id: earlier ? `${ch.docNo}-${earlier + 1}` : ch.docNo,
      order_date: ch.date,
      pickup_location: s.pickup,
      billing_customer_name: ch.name.slice(0, 50),
      billing_last_name: '',
      billing_address: ch.address,
      billing_city: ch.city,
      billing_pincode: ch.pin,
      billing_state: state,
      billing_country: 'India',
      billing_phone: ch.phone,
      shipping_is_billing: true,
      order_items: items,
      payment_method: x.cod ? 'COD' : 'Prepaid',
      sub_total: subTotal,
      length: x.lengthCm,
      breadth: x.breadthCm,
      height: x.heightCm,
      weight: x.weightGrams / 1000,
    }),
  });
  const orderId = made.body?.order_id;
  const shipmentId = made.body?.shipment_id;
  if (
    made.status < 200 ||
    made.status >= 300 ||
    !/^[0-9]{1,20}$/.test(String(orderId ?? '')) ||
    !/^[0-9]{1,20}$/.test(String(shipmentId ?? ''))
  )
    return fail(problemOf(made), made.status === 0 ? 502 : 409);
  // The order now exists at Shiprocket, so record it whatever happens next.
  const a = await assignAwb(s.token, String(shipmentId));
  const id = v7();
  await c.tx.execute(
    sql`insert into erp_shipment(id,org_id,challan_id,provider_order_id,provider_shipment_id,awb,courier,cod,weight_g,length_cm,breadth_cm,height_cm,created_by,updated_by)
      values(${id},${c.org},${x.challan},${String(orderId)},${String(shipmentId)},${a.awb},${a.courier},${x.cod},${x.weightGrams},${x.lengthCm},${x.breadthCm},${x.heightCm},${c.user},${c.user})`,
  );
  return { id, awb: a.awb, courier: a.courier, problem: a.problem };
}

type Stored = {
  order: string;
  shipment: string;
  awb: string | null;
  status: Status;
};

async function stored(c: Ctx, id: string) {
  const r = (
    await rows<Stored>(
      c.tx,
      sql`select provider_order_id "order",provider_shipment_id shipment,awb,status from erp_shipment where id=${id}`,
    )
  )[0];
  if (!r) return fail('SHIPMENT_NOT_FOUND', 404);
  return r;
}

function statusOf(text: string): Status {
  const t = text.toUpperCase();
  if (t.includes('RTO')) return 'returned';
  if (t.includes('DELIVERED')) return 'delivered';
  if (t.includes('CANCEL')) return 'cancelled';
  if (/PICKED|TRANSIT|OUT FOR|SHIPPED|REACHED|DISPATCH/.test(t))
    return 'in_transit';
  return 'booked';
}

async function save(
  c: Ctx,
  id: string,
  set: {
    awb?: string | null;
    courier?: string | null;
    status?: Status;
    tracking?: string | null;
  },
) {
  await c.tx.execute(
    sql`update erp_shipment set
      awb=coalesce(${set.awb ?? null},awb),courier=coalesce(${set.courier ?? null},courier),
      status=coalesce(${set.status ?? null},status),tracking=coalesce(${set.tracking ?? null},tracking),
      checked_at=now(),updated_at=now(),updated_by=${c.user},version=version+1 where id=${id}`,
  );
}

export async function shipmentTrack(c: Ctx, x: Cmd<'shipmentTrack'>) {
  const s = await stored(c, x.id);
  if (s.status === 'cancelled') return { id: x.id, status: s.status };
  const k = await session(c);
  // No courier yet (for example the wallet was low): ask again.
  if (!s.awb) {
    const a = await assignAwb(k.token, s.shipment);
    if (!a.awb) return { id: x.id, status: s.status, problem: a.problem };
    await save(c, x.id, { awb: a.awb, courier: a.courier });
    return { id: x.id, status: s.status, awb: a.awb, courier: a.courier };
  }
  // https://apidocs.shiprocket.in/ : Tracking > Get Tracking through AWB
  const r = await call('/courier/track/awb/' + encodeURIComponent(s.awb), {
    method: 'GET',
    token: k.token,
  });
  const data = r.body?.tracking_data as
    { shipment_track?: { current_status?: unknown }[] } | undefined;
  const current = data?.shipment_track?.[0]?.current_status;
  if (r.status < 200 || r.status >= 300 || typeof current !== 'string')
    return { id: x.id, status: s.status, problem: problemOf(r) };
  const status = statusOf(current);
  await save(c, x.id, { status, tracking: current.slice(0, 60) });
  return { id: x.id, status, tracking: current.slice(0, 60) };
}

export async function shipmentLabel(c: Ctx, x: Cmd<'shipmentLabel'>) {
  const s = await stored(c, x.id);
  if (!s.awb || s.status === 'cancelled') fail('NO_COURIER_YET', 409);
  const k = await session(c);
  // https://apidocs.shiprocket.in/ : Couriers > Generate Label
  const r = await call('/courier/generate/label', {
    method: 'POST',
    token: k.token,
    body: JSON.stringify({ shipment_id: [Number(s.shipment)] }),
  });
  const url = r.body?.label_url;
  if (
    typeof url !== 'string' ||
    !/^https:\/\/[A-Za-z0-9.-]+(\/[^\s"'<>]*)?$/.test(url) ||
    url.length > 500
  )
    return fail(problemOf(r), r.status === 0 ? 502 : 409);
  return { url };
}

export async function shipmentCancel(c: Ctx, x: Cmd<'shipmentCancel'>) {
  const s = await stored(c, x.id);
  if (s.status !== 'booked') fail('NOT_CANCELLABLE', 409);
  const k = await session(c);
  // https://apidocs.shiprocket.in/ : Orders > Cancel an Order
  const r = await call('/orders/cancel', {
    method: 'POST',
    token: k.token,
    body: JSON.stringify({ ids: [Number(s.order)] }),
  });
  if (r.status < 200 || r.status >= 300)
    return fail(problemOf(r), r.status === 0 ? 502 : 409);
  await save(c, x.id, { status: 'cancelled', tracking: 'Cancelled' });
  return { id: x.id, status: 'cancelled' as const };
}
