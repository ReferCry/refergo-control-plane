-- Synthetic demo baseline fixtures for ReferGo Control Plane (zero real PII).
-- Every insert uses explicit WHERE NOT EXISTS guards for strict idempotency.
-- All orders resolve agencies.id dynamically via external_code.
-- Synthetic allowlist: DNI 12345678 and masked phones containing '*'.

BEGIN;

-- 1. Synthetic agencies requiring manual review (NULL coordinates, needs_review = TRUE, active = FALSE)
INSERT INTO refergo_bot.agencies (
    brand, external_code, name, department, province, district,
    address, reference, lat, lng, active,
    source, needs_review, reference_curated, metadata, missing_streak
)
SELECT
    v.brand, v.external_code, v.name, v.department, v.province, v.district,
    v.address, v.reference, NULL, NULL, FALSE,
    'sync', TRUE, FALSE, jsonb_build_object('fixture_key', v.fixture_key, 'synthetic', TRUE), 3
FROM (VALUES
    ('shalom', 'SH-SYNTH-NULL-01', 'Shalom Synthetic Pending Geocode', 'Cusco', 'Cusco', 'Wanchaq',
     'Av. De La Cultura 1200 (Fixture)', 'SYNTHETIC TEST FIXTURE — MISSING GPS', 'demo-agency-null-01'),
    ('olva', 'OL-SYNTH-REVIEW-02', 'Olva Synthetic Needs Review', 'Arequipa', 'Arequipa', 'Yanahuara',
     'Av. Ejército 450 (Fixture)', 'SYNTHETIC TEST FIXTURE — NO REAL PII', 'demo-agency-review-02')
) AS v(brand, external_code, name, department, province, district, address, reference, fixture_key)
WHERE NOT EXISTS (
    SELECT 1 FROM refergo_bot.agencies a WHERE a.external_code = v.external_code
);

-- 2. Synthetic demo orders (>= 4 rows with is_demo = TRUE, DNI 12345678, masked phones)
INSERT INTO refergo_bot.orders (
    customer_phone, dni, full_name, recipient_phone, agency_id, status, is_demo, raw_payload, created_at
)
SELECT
    v.customer_phone,
    '12345678',
    v.full_name,
    v.recipient_phone,
    a.id,
    'CONFIRMED',
    TRUE,
    jsonb_build_object(
        'fixture_key', v.fixture_key,
        'synthetic', TRUE,
        'total_pen', v.total_pen,
        'note', 'SYNTHETIC TEST FIXTURE — NO REAL PII'
    ),
    NOW() - v.age_interval
FROM (VALUES
    ('conv:demo-locked-45m', 'Demo Sender 01 (Synthetic)', '9***00011', 'SH-TRU-MANSICHE', 45.50, INTERVAL '6 hours', 'demo-order-01'),
    ('conv:demo-unpaused-01', 'Demo Sender 02 (Synthetic)', '9***00022', 'SH-LIM-MIRAFLORES', 89.00, INTERVAL '4 hours', 'demo-order-02'),
    ('bsuid:demo-lead-03', 'Demo Sender 03 (Synthetic)', '9***00033', 'OL-TRU-TUPAC', 120.00, INTERVAL '2 hours', 'demo-order-03'),
    ('conv:demo-unpaused-01', 'Demo Sender 04 (Synthetic)', '9***00044', 'OL-LIM-SANISIDRO', 62.40, INTERVAL '45 minutes', 'demo-order-04')
) AS v(customer_phone, full_name, recipient_phone, external_code, total_pen, age_interval, fixture_key)
JOIN refergo_bot.agencies a ON a.external_code = v.external_code
WHERE NOT EXISTS (
    SELECT 1 FROM refergo_bot.orders o WHERE o.raw_payload->>'fixture_key' = v.fixture_key
);

-- 3. Synthetic bot_sessions: one 45m-locked session + unpaused sessions (conv: and Meta BSUID keys)
INSERT INTO refergo_bot.bot_sessions (
    phone_number, conversation_id, current_step, context_data, human_takeover_until, created_at, updated_at
)
SELECT
    v.phone_number,
    v.conversation_id,
    v.current_step,
    jsonb_build_object(
        'fixture_key', v.fixture_key,
        'step', v.current_step,
        'selectedBrand', v.selected_brand,
        'lastIntent', v.last_intent,
        'displayPhoneMasked', v.display_phone_masked,
        'synthetic', TRUE
    ),
    v.human_takeover_until,
    NOW() - INTERVAL '3 hours',
    NOW() - INTERVAL '10 minutes'
FROM (VALUES
    ('conv:demo-locked-45m', 'conv:demo-locked-45m', 'HUMAN_HANDOFF', 'shalom', 'human_requested', '+51 9** *** 001', NOW() + INTERVAL '45 minutes', 'demo-session-locked-45m'),
    ('conv:demo-unpaused-01', 'conv:demo-unpaused-01', 'AGENCY_SELECTION', 'olva', 'shipping_quote', '+51 9** *** 002', NULL::timestamptz, 'demo-session-unpaused-01'),
    ('bsuid:demo-lead-03', 'conv:demo-bsuid-03', 'CLOSING_READY', 'shalom', 'bulk_plan_inquiry', '+51 9** *** 003', NULL::timestamptz, 'demo-session-bsuid-03')
) AS v(phone_number, conversation_id, current_step, selected_brand, last_intent, display_phone_masked, human_takeover_until, fixture_key)
WHERE NOT EXISTS (
    SELECT 1 FROM refergo_bot.bot_sessions s WHERE s.phone_number = v.phone_number
);

-- 4. OPEN ai_escalations across multiple categories
INSERT INTO refergo_bot.ai_escalations (
    phone_number, conversation_id, sender_name, category, reason,
    customer_message, bot_bridge_reply, lead_profile,
    telegram_notified, fallback_email_sent, status, created_at
)
SELECT
    v.phone_number,
    v.conversation_id,
    v.sender_name,
    v.category,
    v.reason,
    v.customer_message,
    v.bot_bridge_reply,
    jsonb_build_object(
        'fixture_key', v.fixture_key,
        'intent', v.intent,
        'brand', v.brand,
        'district', v.district,
        'packageTier', v.package_tier,
        'synthetic', TRUE
    ),
    TRUE,
    FALSE,
    'OPEN',
    NOW() - v.age_interval
FROM (VALUES
    ('conv:demo-locked-45m', 'conv:demo-locked-45m', 'Synthetic Merchant A', 'FRUSTRATION_OR_RISK',
     'Customer requested immediate supervisor review for delayed agency confirmation.',
     'My parcel label was pending for 20 minutes, please connect a human agent.',
     'Connecting you to an operations advisor now. Bot replies are paused.',
     'complaint_escalation', 'shalom', 'Trujillo', 'pro', INTERVAL '50 minutes', 'demo-esc-01'),
    ('conv:demo-unpaused-01', 'conv:demo-unpaused-01', 'Synthetic Merchant B', 'HUMAN_REQUESTED',
     'Merchant asked for manual verification of pickup branch.',
     'Can someone confirm if Miraflores agency accepts fragile boxes?',
     'Transferring your request to a human specialist shortly.',
     'agency_verification', 'olva', 'Miraflores', 'basico', INTERVAL '35 minutes', 'demo-esc-02'),
    ('bsuid:demo-lead-03', 'conv:demo-bsuid-03', 'Synthetic Merchant C', 'CLOSING_READY',
     'High-volume store ready to activate monthly dispatch plan.',
     'We ship 120 parcels weekly between Lima and Trujillo and want onboarding.',
     'Great! Sharing your profile with our onboarding team.',
     'plan_activation', 'shalom', 'San Isidro', 'chamba_pro', INTERVAL '20 minutes', 'demo-esc-03'),
    ('bsuid:demo-lead-03', 'conv:demo-bsuid-03', 'Synthetic Merchant D', 'MEETING_REQUEST',
     'Lead requested a 15-minute technical demo call.',
     'Could we schedule a quick call about invoice integration tomorrow?',
     'I have flagged a meeting request for our team.',
     'integration_call', 'olva', 'Los Olivos', 'enterprise', INTERVAL '12 minutes', 'demo-esc-04')
) AS v(phone_number, conversation_id, sender_name, category, reason, customer_message, bot_bridge_reply, intent, brand, district, package_tier, age_interval, fixture_key)
WHERE NOT EXISTS (
    SELECT 1 FROM refergo_bot.ai_escalations e WHERE e.lead_profile->>'fixture_key' = v.fixture_key
);

-- 5. Unresolved failed_deliveries rows
INSERT INTO refergo_bot.failed_deliveries (
    workflow_id, phone_number, conversation_id, error_code, error_summary, payload_meta, resolved, created_at
)
SELECT
    v.workflow_id,
    v.phone_number,
    v.conversation_id,
    v.error_code,
    v.error_summary,
    jsonb_build_object(
        'fixture_key', v.fixture_key,
        'channel', v.channel,
        'workflow', v.workflow_id,
        'nodeName', v.node_name,
        'retryCount', v.retry_count,
        'synthetic', TRUE
    ),
    FALSE,
    NOW() - v.age_interval
FROM (VALUES
    ('wf-order-dispatch', 'conv:demo-unpaused-01', 'conv:demo-unpaused-01', 'WEBHOOK_TIMEOUT',
     'Upstream WhatsApp provider timed out after 5000ms.', 'whatsapp', 'SendOrderConfirmation', 2, INTERVAL '40 minutes', 'demo-fd-01'),
    ('wf-ai-advisor', 'bsuid:demo-lead-03', 'conv:demo-bsuid-03', 'LLM_RATE_LIMIT',
     'Primary LLM quota reached; fallback bridge message queued.', 'whatsapp', 'AdvisorReplyNode', 1, INTERVAL '25 minutes', 'demo-fd-02'),
    ('wf-sync-alerts', 'conv:demo-locked-45m', 'conv:demo-locked-45m', 'META_TEMPLATE_REJECTED',
     'Template status_update_v2 rejected pending category review.', 'telegram', 'NotifyFallbackAlert', 3, INTERVAL '15 minutes', 'demo-fd-03')
) AS v(workflow_id, phone_number, conversation_id, error_code, error_summary, channel, node_name, retry_count, age_interval, fixture_key)
WHERE NOT EXISTS (
    SELECT 1 FROM refergo_bot.failed_deliveries fd WHERE fd.payload_meta->>'fixture_key' = v.fixture_key
);

-- 6. Rate limit counters relative to America/Lima current date (including wa_outbound_msgs)
INSERT INTO refergo_bot.rate_limits (
    phone_number, metric, bucket_date, count, updated_at
)
SELECT
    'conv:demo-rate-bucket',
    v.metric,
    (NOW() AT TIME ZONE 'America/Lima')::date,
    v.count,
    NOW()
FROM (VALUES
    ('ai_turns', 42),
    ('audio_turns', 7),
    ('real_dni_lookups', 18),
    ('wa_outbound_msgs', 134)
) AS v(metric, count)
WHERE NOT EXISTS (
    SELECT 1
    FROM refergo_bot.rate_limits r
    WHERE r.phone_number = 'conv:demo-rate-bucket'
      AND r.metric = v.metric
      AND r.bucket_date = (NOW() AT TIME ZONE 'America/Lima')::date
);

-- 7. agency_sync_runs including one aborted_circuit_breaker entry
INSERT INTO refergo_bot.agency_sync_runs (
    brand, provider, status, dry_run, fetched_count, inserted_count, updated_count, deactivated_count,
    diff_summary, started_at, finished_at, error_message
)
SELECT
    v.brand,
    v.provider,
    v.status,
    FALSE,
    v.fetched_count,
    v.inserted_count,
    v.updated_count,
    v.deactivated_count,
    v.diff_summary,
    NOW() - v.started_age,
    NOW() - v.finished_age,
    v.error_message
FROM (VALUES
    ('olva', 'olva-directory-v2', 'success', 14, 0, 2, 0,
     jsonb_build_object(
         'fixture_key', 'demo-sync-success-01',
         'fetchedCount', 14,
         'addedCount', 0,
         'updatedCount', 2,
         'missingStreakCount', 0
     ),
     INTERVAL '1 day', INTERVAL '23 hours 58 minutes', NULL),
    ('shalom', 'shalom-directory-v2', 'aborted_circuit_breaker', 2, 0, 0, 0,
     jsonb_build_object(
         'fixture_key', 'demo-sync-aborted-01',
         'fetchedCount', 2,
         'addedCount', 0,
         'updatedCount', 0,
         'missingStreakCount', 6,
         'abortReason', 'Fetched agency count dropped >75% vs baseline (circuit breaker triggered).'
     ),
     INTERVAL '3 hours', INTERVAL '2 hours 59 minutes', 'Circuit breaker aborted sync before deactivation.')
) AS v(brand, provider, status, fetched_count, inserted_count, updated_count, deactivated_count, diff_summary, started_age, finished_age, error_message)
WHERE NOT EXISTS (
    SELECT 1 FROM refergo_bot.agency_sync_runs r WHERE r.diff_summary->>'fixture_key' = v.diff_summary->>'fixture_key'
);

COMMIT;
