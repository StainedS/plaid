import express from 'express';
import {
    createLinkTokenController,
    createSandboxPublicTokenController,
    exchangePublicTokenController,
    syncTransactionsController,
    getBalanceSummaryController,
    getRecurringTransactionsController,
} from '../controllers/plaidController.js';

const router = express.Router();

router.post('/link-token', createLinkTokenController);
router.post('/sandbox-public-token', createSandboxPublicTokenController);
router.post('/exchange', exchangePublicTokenController);    
router.post('/sync', syncTransactionsController);
router.get('/balances/summary', getBalanceSummaryController);
router.get('/recurring', getRecurringTransactionsController);

export default router;
