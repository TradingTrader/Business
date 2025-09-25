import { Router } from 'express';
import { findMatches, getAllUsers, getUserById } from '../controllers/matchingController';
import { authenticateToken } from '../middleware/auth';

const router = Router();

// Todas las rutas requieren autenticación
router.use(authenticateToken);

router.get('/matches', findMatches);
router.get('/users', getAllUsers);
router.get('/users/:id', getUserById);

export default router;