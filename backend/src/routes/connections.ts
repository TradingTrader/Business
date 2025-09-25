import { Router } from 'express';
import { 
  sendConnectionRequest, 
  respondToConnection, 
  getMyConnections, 
  getPendingRequests 
} from '../controllers/connectionController';
import { authenticateToken } from '../middleware/auth';

const router = Router();

// Todas las rutas requieren autenticación
router.use(authenticateToken);

router.post('/send', sendConnectionRequest);
router.post('/respond', respondToConnection);
router.get('/my-connections', getMyConnections);
router.get('/pending', getPendingRequests);

export default router;