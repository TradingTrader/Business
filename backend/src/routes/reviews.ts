import { Router } from 'express';
import { 
  createReview,
  getUserReviews,
  reportUser
} from '../controllers/reviewController';
import { authenticateToken } from '../middleware/auth';

const router = Router();

router.use(authenticateToken);

router.post('/', createReview);
router.get('/user/:userId', getUserReviews);
router.post('/report', reportUser);

export default router;