import { Router } from 'express';
import { 
  getChatMessages,
  sendMessage,
  getUserChats,
  createDirectChat
} from '../controllers/chatController';
import { authenticateToken } from '../middleware/auth';

const router = Router();

router.use(authenticateToken);

router.get('/my-chats', getUserChats);
router.get('/:chatId/messages', getChatMessages);
router.post('/message', sendMessage);
router.post('/direct', createDirectChat);

export default router;