CREATE OR REPLACE VIEW recurring_streams_v AS
SELECT 
    "userId" as user_id,
    direction,
    merchant,
    frequency,
    "avgAmount" as avg_amount,
    occurrences,
    "lastDate" as last_date,
    "nextEstimatedDate" as next_estimated_date
FROM "RecurringStream";

CREATE OR REPLACE VIEW cash_snapshot_v AS
WITH account_totals AS (
    SELECT 
        a."itemId",
        i."userId",
        SUM(CASE 
            WHEN a.type = 'depository' AND a.subtype = 'checking' THEN b.current
            ELSE 0 
        END) as chequing_total,
        SUM(CASE 
            WHEN a.type = 'depository' AND a.subtype = 'savings' THEN b.current
            ELSE 0 
        END) as savings_total,
        SUM(CASE 
            WHEN a.type = 'credit' THEN b.current
            ELSE 0 
        END) as credit_cards_total_owed
    FROM "Account" a
    JOIN "Item" i ON a."itemId" = i.id
    LEFT JOIN "Balance" b ON a.id = b."accountId"
    WHERE b.id IN (
        SELECT MAX(id) 
        FROM "Balance" 
        GROUP BY "accountId"
    )
    GROUP BY a."itemId", i."userId"
)
SELECT 
    "userId" as user_id,
    SUM(chequing_total) as chequing_total,
    SUM(savings_total) as savings_total,
    SUM(credit_cards_total_owed) as credit_cards_total_owed,
    SUM(chequing_total + savings_total - credit_cards_total_owed) as net_cash,
    NOW() as as_of
FROM account_totals
GROUP BY "userId";
