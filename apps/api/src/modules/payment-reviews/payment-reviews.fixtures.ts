import type pg from "pg";

export interface PaymentReviewFixtureDef {
  fixtureOrderKey: string;
  provider: "yape" | "plin";
  amountPen: string;
  operationCode: string;
  fixtureSvgKey: string;
}

export const PAYMENT_REVIEW_FIXTURES: readonly PaymentReviewFixtureDef[] = [
  {
    fixtureOrderKey: "demo-order-01",
    provider: "yape",
    amountPen: "45.50",
    operationCode: "OP-YAPE-0001",
    fixtureSvgKey: "receipt-yape-1.svg",
  },
  {
    fixtureOrderKey: "demo-order-02",
    provider: "yape",
    amountPen: "89.00",
    operationCode: "OP-YAPE-0002",
    fixtureSvgKey: "receipt-yape-2.svg",
  },
  {
    fixtureOrderKey: "demo-order-03",
    provider: "plin",
    amountPen: "120.00",
    operationCode: "OP-PLIN-0001",
    fixtureSvgKey: "receipt-plin-1.svg",
  },
  {
    fixtureOrderKey: "demo-order-04",
    provider: "plin",
    amountPen: "62.40",
    operationCode: "OP-PLIN-0002",
    fixtureSvgKey: "receipt-plin-2.svg",
  },
];

export async function seedPaymentReviewsForSession(
  client: pg.PoolClient,
  demoSessionId: string,
): Promise<number> {
  const orderRows = await client.query<{ id: string; fixture_key: string | null }>(
    `SELECT id::text, raw_payload->>'fixture_key' AS fixture_key
     FROM refergo_bot.orders
     WHERE is_demo = TRUE
     ORDER BY id ASC`,
  );

  const byKey = new Map<string, number>();
  const orderedIds: number[] = [];
  for (const row of orderRows.rows) {
    const numId = Number(row.id);
    orderedIds.push(numId);
    if (row.fixture_key) {
      byKey.set(row.fixture_key, numId);
    }
  }

  let inserted = 0;
  for (let i = 0; i < PAYMENT_REVIEW_FIXTURES.length; i++) {
    const fixture = PAYMENT_REVIEW_FIXTURES[i];
    if (!fixture) continue;
    const orderId = byKey.get(fixture.fixtureOrderKey) ?? orderedIds[i] ?? orderedIds[0];
    if (orderId === undefined) {
      continue;
    }

    const res = await client.query(
      `INSERT INTO refergo_ops.payment_reviews
         (demo_session_id, order_id, provider, amount_pen, operation_code, fixture_svg_key, status, rejection_reason, version, updated_at)
       VALUES ($1, $2, $3, $4::numeric(10,2), $5, $6, 'PENDING_REVIEW', NULL, 1, NOW())
       ON CONFLICT (demo_session_id, order_id, provider, operation_code) DO NOTHING`,
      [
        demoSessionId,
        orderId,
        fixture.provider,
        fixture.amountPen,
        fixture.operationCode,
        fixture.fixtureSvgKey,
      ],
    );
    inserted += res.rowCount ?? 0;
  }

  return inserted;
}
