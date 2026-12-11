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
  bulkSendManual,
  // New Settings Imports
  getSystemSettings,
  updateSystemSettings,
  toggleQueueStatus
} from '../controllers/campaignController';
import { protect } from '../middlewares/authMiddleware';

const router = express.Router();

// --- COMMAND CENTER ROUTES (Must be before /:id) ---
router.route('/system/settings')
  .get(protect, getSystemSettings)
  .put(protect, updateSystemSettings);

router.route('/system/toggle-queue')
  .post(protect, toggleQueueStatus);

// --- STANDARD ROUTES ---
router.route('/')
  .get(protect, getCampaigns)
  .post(protect, createCampaign);

router.route('/:id/checkin').post(protect, checkInAttendee);
router.route('/:id/reset-checkin').post(protect, resetCheckIn); 
router.route('/:id/recipients').post(protect, appendRecipients);
router.route('/:id/retry-recipient').post(protect, retryRecipient);
router.route('/:id/send-manual').post(protect, sendManualEmail);
router.route('/:id/bulk-retry').post(protect, bulkRetryRecipients);
router.route('/:id/bulk-send-manual').post(protect, bulkSendManual);

router.route('/:id')
  .get(protect, getCampaignById)
  .put(protect, updateCampaign)
  .delete(protect, deleteCampaign);

export default router;