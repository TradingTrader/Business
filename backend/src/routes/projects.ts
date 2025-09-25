import { Router } from 'express';
import { 
  createProject,
  getAllProjects,
  getProjectById,
  joinProject,
  respondToJoinRequest,
  getMyProjects,
  createMilestone
} from '../controllers/projectController';
import { authenticateToken } from '../middleware/auth';

const router = Router();

router.use(authenticateToken);

router.post('/', createProject);
router.get('/', getAllProjects);
router.get('/my-projects', getMyProjects);
router.get('/:id', getProjectById);
router.post('/join', joinProject);
router.post('/respond-join', respondToJoinRequest);
router.post('/milestones', createMilestone);

export default router;