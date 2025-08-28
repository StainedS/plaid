import { Configuration, PlaidApi, PlaidEnvironments } from 'plaid';

if (!process.env.PLAID_CLIENT_ID) {
    throw new Error('PLAID_CLIENT_ID environment variable is required');
}
if (!process.env.PLAID_SECRET) {
    throw new Error('PLAID_SECRET environment variable is required');
}
if (!process.env.PLAID_ENV) {
    throw new Error('PLAID_ENV environment variable is required');
}

const configuration = new Configuration({
    basePath: PlaidEnvironments[process.env.PLAID_ENV],
    baseOptions: {
        headers: {
            'PLAID-CLIENT-ID': process.env.PLAID_CLIENT_ID,
            'PLAID-SECRET': process.env.PLAID_SECRET,
        },
    },
});

const plaidClient = new PlaidApi(configuration);

export async function createLinkToken(userId) {
    const request = {
        user: {
            client_user_id: userId,
            phone_number: '+1 415 5550123'
        },
        client_name: 'Personal Finance App',
        products: ['transactions'],
        transactions: {
            days_requested: 730
        },
        country_codes: ['US'],
        language: 'en',
        webhook: 'https://sample-web-hook.com',
        account_filters: {
            depository: {
                account_subtypes: ['checking', 'savings']
            },
            credit: {
                account_subtypes: ['credit card']
            }
        }
    }

    const response = await plaidClient.linkTokenCreate(request);
    return response.data;
}

export async function createSandboxPublicToken(userId) {
    try {
        const publicToken = await plaidClient.sandboxPublicTokenCreate({
            institution_id: 'ins_109508',
            initial_products: ['transactions', 'auth']
        })
        return publicToken.data.public_token;
    } catch (error) {
        console.error('Plaid API error during sandbox link token creation:', error);
        throw new Error('Failed to create sandbox link token with Plaid');
    }
}
export async function exchangePublicToken(publicToken) {
    if (!publicToken) {
        throw new Error('Public token is required');
    }

    const request = {
        public_token: publicToken
    };

    try {
        const response = await plaidClient.itemPublicTokenExchange(request);
        return {
            accessToken: response.data.access_token,
            itemId: response.data.item_id
        };
    } catch (error) {
        console.error('Plaid API error during token exchange:', error);
        if (error.response && error.response.data) {
            throw new Error(`Plaid API error: ${error.response.data.error_message || error.response.data.error_code || 'Unknown error'}`);
        }
        throw new Error('Failed to exchange public token with Plaid');
    }
}

export async function getAccounts(accessToken) {
    const request = {
        access_token: accessToken
    };

    const response = await plaidClient.accountsGet(request);
    return response.data.accounts;
}

export async function getAccountBalances(accessToken) {
    const request = {
        access_token: accessToken
    };

    const response = await plaidClient.accountsBalanceGet(request);
    return response.data.accounts;
}

export async function syncTransactions(accessToken, cursor = null) {
    const request = {
        access_token: accessToken,
        options: {
            include_personal_finance_category: true
        }
    };

    if (cursor) {
        request.cursor = cursor;
    }

    const response = await plaidClient.transactionsSync(request);
    return {
        transactions: response.data.added,
        hasMore: response.data.has_more,
        nextCursor: response.data.next_cursor
    };
}

export async function getRecurringTransactions(accessToken) {
    try {
        const request = {
            access_token: accessToken
        };

        const response = await plaidClient.transactionsRecurringGet(request);
        console.log(JSON.stringify(response.data));
        return response.data;
    } catch (error) {
        console.error('Plaid API error during recurring transactions retrieval:', error);
        throw new Error('Failed to retrieve recurring transactions with Plaid');
    }
}
