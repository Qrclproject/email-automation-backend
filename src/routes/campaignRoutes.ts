import express from 'express';
import { 
  getCampaigns, 
  getCampaignById, 
  createCampaign, 
  updateCampaign, 
  deleteCampaign,
  checkInAttendee,
  appendRecipients,
  resetCheckIn,
  retryRecipient // <-- Imported the new controller
} from '../controllers/campaignController';
import { protect } from '../middlewares/authMiddleware';

const router = express.Router();

router.route('/')
  .get(protect, getCampaigns)
  .post(protect, createCampaign);

// Check-in Routes
router.route('/:id/checkin')
  .post(protect, checkInAttendee);

router.route('/:id/reset-checkin')
  .post(protect, resetCheckIn); 

// Append Recipients Route
router.route('/:id/recipients')
  .post(protect, appendRecipients);

// Retry Single Recipient Route
router.route('/:id/retry-recipient')
  .post(protect, retryRecipient); // <-- Added the new route

router.route('/:id')
  .get(protect, getCampaignById)
  .put(protect, updateCampaign)
  .delete(protect, deleteCampaign);

export default router;