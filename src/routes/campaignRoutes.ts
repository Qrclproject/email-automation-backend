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
  retryRecipient,
  sendManualEmail,
  bulkRetryRecipients,
  bulkSendManual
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

// Retry Single Recipient Route (Adds to queue)
router.route('/:id/retry-recipient')
  .post(protect, retryRecipient);

// Send Manual Route (Bypasses queue, sends immediately)
router.route('/:id/send-manual')
  .post(protect, sendManualEmail);

// Bulk Actions Routes
router.route('/:id/bulk-retry')
  .post(protect, bulkRetryRecipients);

router.route('/:id/bulk-send-manual')
  .post(protect, bulkSendManual);

// Standard CRUD routes
router.route('/:id')
  .get(protect, getCampaignById)
  .put(protect, updateCampaign)
  .delete(protect, deleteCampaign);

export default router;