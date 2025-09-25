import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { createServer } from 'http';
import { Server } from 'socket.io';
import authRoutes from './routes/auth';
import matchingRoutes from './routes/matching';
import connectionRoutes from './routes/connections';
import projectRoutes from './routes/projects';
import chatRoutes from './routes/chat';
import proposalRoutes from './routes/proposals';
import reviewRoutes from './routes/reviews';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors({
  origin: process.env.CORS_ORIGIN || 'http://localhost:3000'
}));
app.use(express.json());

// Rutas
app.use('/api/auth', authRoutes);
app.use('/api/matching', matchingRoutes);
app.use('/api/connections', connectionRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/proposals', proposalRoutes);
app.use('/api/reviews', reviewRoutes);

// Health
app.get('/api/health', (_req, res) => {
  res.json({ message: 'Servidor funcionando correctamente!' });
});

// ---- Socket.IO ----
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: process.env.CORS_ORIGIN || 'http://localhost:3000' }
});

// Al conectar, el cliente se unirá a las salas de sus chats
io.on('connection', (socket) => {
  // el cliente manda chatId para unirse a la sala de ese chat
  socket.on('join', (chatId: string) => {
    socket.join(`chat:${chatId}`);
  });
  socket.on('leave', (chatId: string) => {
    socket.leave(`chat:${chatId}`);
  });
});

app.set('io', io);

// Start
httpServer.listen(PORT, () => {
  console.log(`🚀 Servidor corriendo en http://localhost:${PORT}`);
});
