import { Router } from 'express';
import { 
  createProposal,
  getAllProposals,
  respondToProposal,
  getMyProposals,
  acceptProposalResponse
} from '../controllers/proposalController';
import { authenticateToken } from '../middleware/auth';

const router = Router();

router.use(authenticateToken);

router.post('/', createProposal);
router.get('/', getAllProposals);
router.get('/my-proposals', getMyProposals);
router.post('/respond', respondToProposal);
router.post('/accept-response', acceptProposalResponse);

export default router;