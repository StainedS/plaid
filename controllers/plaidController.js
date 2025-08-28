import { prisma } from '../config/database.js';
import { encrypt, decrypt } from '../utils/encryption.js';
import {
    createLinkToken,
    exchangePublicToken,
    getAccounts,
    getAccountBalances,
    syncTransactions,
    getRecurringTransactions,
    createSandboxPublicToken
} from '../services/plaid.js';

export const createLinkTokenController = async (req, res) => {
    try {
        const { userId } = req.body;
        if (!userId) {
            return res.status(400).json({ error: 'userId is required' });
        }

        let user = await prisma.user.findUnique({ where: { id: userId } });
        if (!user) {
            user = await prisma.user.create({ data: { id: userId, email: `${userId}@example.com` } });
        }

        const linkToken = await createLinkToken(userId);
        res.json({ link_token: linkToken });
    } catch (error) {
        console.error('Error creating link token:', error);
        res.status(500).json({ error: 'Failed to create link token' });
    }
};

export const createSandboxPublicTokenController = async (req, res) => {
    try {
        const { userId } = req.body;
        if (!userId) {
            return res.status(400).json({ error: 'userId is required' });
        }

        const publicToken = await createSandboxPublicToken(userId);
        res.json({ public_token: publicToken });
    } catch (error) {
        console.error('Error creating sandbox public token:', error);
        res.status(500).json({ error: 'Failed to create sandbox public token' });
    }
};

export const exchangePublicTokenController = async (req, res) => {
    try {
        let publicToken, userId;

        if (req.headers['content-type']?.includes('application/x-www-form-urlencoded')) {
            publicToken = req.body.public_token;
            userId = 'default-user';
        } else {
            publicToken = req.body.publicToken;
            userId = req.body.userId;
        }

        if (!publicToken) {
            return res.status(400).json({ error: 'publicToken is required' });
        }
        if (!userId) {
            return res.status(400).json({ error: 'userId is required' });
        }

        let user = await prisma.user.findUnique({ where: { id: userId } });
        if (!user) {
            user = await prisma.user.create({
                data: {
                    id: userId,
                    email: `${userId}@example.com`
                }
            });
        }

        const { accessToken, itemId } = await exchangePublicToken(publicToken);

        if (!process.env.ENCRYPTION_KEY) {
            throw new Error('ENCRYPTION_KEY environment variable is required');
        }

        const encryptedAccessToken = encrypt(accessToken);

        const accounts = await getAccounts(accessToken);

        const existingItem = await prisma.item.findUnique({
            where: { plaidItemId: itemId }
        });

        if (existingItem) {
            await prisma.item.update({
                where: { plaidItemId: itemId },
                data: { accessToken: encryptedAccessToken }
            });

            for (const account of accounts) {
                await prisma.account.upsert({
                    where: { plaidAccountId: account.account_id },
                    update: {
                        name: account.name,
                        type: account.type,
                        subtype: account.subtype,
                        mask: account.mask
                    },
                    create: {
                        itemId: existingItem.id,
                        plaidAccountId: account.account_id,
                        name: account.name,
                        type: account.type,
                        subtype: account.subtype,
                        mask: account.mask
                    }
                });
            }

            return res.json({
                access_token: accessToken,
                item_id: itemId,
                error: null
            });
        }

        const item = await prisma.item.create({
            data: {
                userId,
                plaidItemId: itemId,
                accessToken: encryptedAccessToken,
                accounts: {
                    create: accounts.map(account => ({
                        plaidAccountId: account.account_id,
                        name: account.name,
                        type: account.type,
                        subtype: account.subtype,
                        mask: account.mask
                    }))
                }
            }
        });

        res.json({
            access_token: accessToken,
            item_id: itemId,
            error: null
        });
    } catch (error) {
        console.error('Error exchanging public token:', error);

        if (error.message.includes('Plaid API error')) {
            return res.status(400).json({ error: error.message });
        }
        if (error.message.includes('ENCRYPTION_KEY')) {
            return res.status(500).json({ error: 'Server configuration error: Missing encryption key' });
        }
        if (error.message.includes('Public token is required')) {
            return res.status(400).json({ error: error.message });
        }

        res.status(500).json({ error: 'Failed to exchange public token' });
    }
};

export const syncTransactionsController = async (req, res) => {
    try {
        const { userId } = req.body;
        if (!userId) {
            return res.status(400).json({ error: 'userId is required' });
        }

        const items = await prisma.item.findMany({ where: { userId } });
        let totalTransactions = 0;

        for (const item of items) {
            const accessToken = decrypt(item.accessToken);
            let cursor = null;
            let hasMore = true;

            while (hasMore) {
                const { transactions, hasMore: more, nextCursor } = await syncTransactions(accessToken, cursor);

                for (const tx of transactions) {
                    const account = await prisma.account.findUnique({
                        where: { plaidAccountId: tx.account_id }
                    });

                    if (account) {
                        await prisma.transaction.upsert({
                            where: { plaidTransactionId: tx.transaction_id },
                            update: {
                                amount: tx.amount,
                                date: new Date(tx.date),
                                name: tx.name,
                                merchantName: tx.merchant_name,
                                category: tx.category || [],
                                pending: tx.pending,
                                paymentChannel: tx.payment_channel,
                                transactionType: tx.transaction_type
                            },
                            create: {
                                user: { connect: { id: userId } },
                                item: { connect: { id: item.id } },
                                account: { connect: { id: account.id } },
                                plaidTransactionId: tx.transaction_id,
                                amount: tx.amount,
                                date: new Date(tx.date),
                                name: tx.name,
                                merchantName: tx.merchant_name,
                                category: tx.category || [],
                                pending: tx.pending,
                                paymentChannel: tx.payment_channel,
                                transactionType: tx.transaction_type
                            }
                        });
                    }
                }

                totalTransactions += transactions.length;
                cursor = nextCursor;
                hasMore = more;
            }
        }

        res.json({ success: true, transactionsSynced: totalTransactions });
    } catch (error) {
        console.error('Error syncing transactions:', error);
        res.status(500).json({ error: 'Failed to sync transactions' });
    }
};

export const getBalanceSummaryController = async (req, res) => {
    try {
        const { userId } = req.query;
        if (!userId) {
            return res.status(400).json({ error: 'userId is required' });
        }

        const items = await prisma.item.findMany({ where: { userId } });
        let chequingTotal = 0;
        let savingsTotal = 0;
        let creditCardsTotalOwed = 0;

        for (const item of items) {
            const accessToken = decrypt(item.accessToken);
            const balances = await getAccountBalances(accessToken);

            for (const balance of balances) {
                const account = await prisma.account.findUnique({
                    where: { plaidAccountId: balance.account_id }
                });

                if (account) {
                    await prisma.balance.create({
                        data: {
                            accountId: account.id,
                            available: balance.balances.available,
                            current: balance.balances.current,
                            limit: balance.balances.limit,
                            isoCurrencyCode: balance.balances.iso_currency_code,
                            unofficialCurrencyCode: balance.balances.unofficial_currency_code
                        }
                    });

                    if (account.type === 'depository') {
                        if (account.subtype === 'checking') {
                            chequingTotal += balance.balances.current || 0;
                        } else if (account.subtype === 'savings') {
                            savingsTotal += balance.balances.current || 0;
                        }
                    } else if (account.type === 'credit') {
                        creditCardsTotalOwed += balance.balances.current || 0;
                    }
                }
            }
        }

        const netCash = chequingTotal + savingsTotal - creditCardsTotalOwed;

        res.json({
            chequing_total: chequingTotal,
            savings_total: savingsTotal,
            credit_cards_total_owed: creditCardsTotalOwed,
            net_cash: netCash,
            as_of: new Date().toISOString()
        });
    } catch (error) {
        console.error('Error getting balance summary:', error);
        res.status(500).json({ error: 'Failed to get balance summary' });
    }
};

export const getRecurringTransactionsController = async (req, res) => {
    try {
        const { userId, type } = req.query;
        if (!userId) {
            return res.status(400).json({ error: 'userId is required' });
        }

        const items = await prisma.item.findMany({ where: { userId } });
        let allRecurringStreams = [];

        for (const item of items) {
            const accessToken = decrypt(item.accessToken);
            const plaidRecurring = await getRecurringTransactions(accessToken);

            if (plaidRecurring.outflow_streams && plaidRecurring.outflow_streams.length > 0) {
                for (const stream of plaidRecurring.outflow_streams) {
                    if (!type || type === 'outflow') {
                        const streamData = {
                            stream_id: stream.stream_id,
                            account_id: stream.account_id,
                            direction: 'outflow',
                            merchant: stream.merchant_name || stream.description,
                            description: stream.description,
                            frequency: stream.frequency,
                            average_amount: stream.average_amount.amount,
                            last_amount: stream.last_amount.amount,
                            first_date: stream.first_date,
                            last_date: stream.last_date,
                            predicted_next_date: stream.predicted_next_date,
                            status: stream.status,
                            is_active: stream.is_active,
                            personal_finance_category: stream.personal_finance_category,
                            transaction_count: stream.transaction_ids.length
                        };


                        const existingOutflowStream = await prisma.recurringStream.findFirst({
                            where: {
                                userId,
                                merchant: streamData.merchant,
                                direction: streamData.direction
                            }
                        });

                        if (existingOutflowStream) {
                            await prisma.recurringStream.update({
                                where: { id: existingOutflowStream.id },
                                data: {
                                    frequency: streamData.frequency,
                                    avgAmount: streamData.average_amount,
                                    occurrences: streamData.transaction_count,
                                    lastDate: new Date(streamData.last_date),
                                    nextEstimatedDate: new Date(streamData.predicted_next_date),
                                }
                            });
                        } else {
                            await prisma.recurringStream.create({
                                data: {
                                    user: { connect: { id: userId } },
                                    direction: streamData.direction,
                                    merchant: streamData.merchant,
                                    frequency: streamData.frequency,
                                    avgAmount: streamData.average_amount,
                                    occurrences: streamData.transaction_count,
                                    lastDate: new Date(streamData.last_date),
                                    nextEstimatedDate: new Date(streamData.predicted_next_date),
                                }
                            });
                        }

                        allRecurringStreams.push(streamData);
                    }
                }
            }

            if (plaidRecurring.inflow_streams && plaidRecurring.inflow_streams.length > 0) {
                for (const stream of plaidRecurring.inflow_streams) {
                    if (!type || type === 'inflow') {
                        const streamData = {
                            stream_id: stream.stream_id,
                            account_id: stream.account_id,
                            direction: 'inflow',
                            merchant: stream.merchant_name || stream.description,
                            description: stream.description,
                            frequency: stream.frequency,
                            average_amount: stream.average_amount.amount,
                            last_amount: stream.last_amount.amount,
                            first_date: stream.first_date,
                            last_date: stream.last_date,
                            predicted_next_date: stream.predicted_next_date,
                            status: stream.status,
                            is_active: stream.is_active,
                            personal_finance_category: stream.personal_finance_category,
                            transaction_count: stream.transaction_ids.length
                        };

                        const existingInflowStream = await prisma.recurringStream.findFirst({
                            where: {
                                userId,
                                merchant: streamData.merchant,
                                direction: streamData.direction
                            }
                        });

                        if (existingInflowStream) {
                            await prisma.recurringStream.update({
                                where: { id: existingInflowStream.id },
                                data: {
                                    frequency: streamData.frequency,
                                    avgAmount: streamData.average_amount,
                                    occurrences: streamData.transaction_count,
                                    lastDate: new Date(streamData.last_date),
                                    nextEstimatedDate: new Date(streamData.predicted_next_date),
                                }
                            });
                        } else {

                            await prisma.recurringStream.create({
                                data: {
                                    user: { connect: { id: userId } },
                                    direction: streamData.direction,
                                    merchant: streamData.merchant,
                                    frequency: streamData.frequency,
                                    avgAmount: streamData.average_amount,
                                    occurrences: streamData.transaction_count,
                                    lastDate: new Date(streamData.last_date),
                                    nextEstimatedDate: new Date(streamData.predicted_next_date),
                                }
                            });
                        }

                        allRecurringStreams.push(streamData);
                    }
                }
            }
        }

        if (type) {
            allRecurringStreams = allRecurringStreams.filter(stream => stream.direction === type);
        }

        allRecurringStreams.sort((a, b) => Math.abs(b.average_amount) - Math.abs(a.average_amount));

        res.json(allRecurringStreams);
    } catch (error) {
        console.error('Error getting recurring transactions:', error);
        res.status(500).json({ error: 'Failed to get recurring transactions' });
    }
};
