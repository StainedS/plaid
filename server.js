import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { prisma } from "./config/database.js";
import plaidRoutes from "./routes/plaid.js";

dotenv.config();

const app = express();

app.use(cors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));

prisma.$connect().then(() => {
    console.log('Connected to database');
}).catch((error) => {
    console.error('Error connecting to database', error);
});

app.use(express.json());

app.use('/api', plaidRoutes);

app.get('/health', (req, res) => {
    res.json({ status: 'ok' });
});

const PORT = process.env.PORT || 8080;

app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});

process.on('SIGINT', async () => {
    await prisma.$disconnect();
    process.exit(0);
});