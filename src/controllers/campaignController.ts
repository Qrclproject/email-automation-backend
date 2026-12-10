import { Request, Response } from 'express';
import Campaign from '../models/Campaign';
import Account from '../models/Account';
import { addEmailsToQueue } from '../services/queueService';

export const getCampaigns = async (req: Request, res: Response) => {
  try {
    const campaigns = await Campaign.find().sort({ createdAt: -1 });
    res.json(campaigns);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const getCampaignById = async (req: Request, res: Response) => {
  try {
    const campaign = await Campaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' });
    res.json(campaign);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const createCampaign = async (req: Request, res: Response) => {
  try {
    const { senderAccount, recipients, subject, emailBody, variableMappings } = req.body;
    
    const newCampaign = await Campaign.create({
      ...req.body,
      sentCount: 0,
      failedCount: 0,
      progress: 0
    });

    const account = await Account.findOne({ email: senderAccount });
    
    if (account && account.refreshToken) {
      await addEmailsToQueue(
        newCampaign._id.toString(),
        recipients,
        subject,
        emailBody,
        account.email,
        account.refreshToken,
        variableMappings || {}
      );
    } else {
      console.log('⚠️ Account not found or missing refresh token. Emails not queued.');
    }

    res.status(201).json(newCampaign);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const appendRecipients = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { recipients } = req.body; 

    const campaign = await Campaign.findById(id);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' });

    campaign.recipients.push(...recipients);
    campaign.status = 'Sending';
    await campaign.save();

    const account = await Account.findOne({ email: campaign.senderAccount });
    
    if (account && account.refreshToken) {
      await addEmailsToQueue(
        campaign._id.toString(),
        recipients, 
        campaign.subject,
        campaign.emailBody,
        account.email,
        account.refreshToken,
        campaign.variableMappings || {}
      );
    } else {
      return res.status(400).json({ message: 'Sender account missing or token invalid. Cannot queue emails.' });
    }

    res.status(200).json({ success: true, campaign });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const updateCampaign = async (req: Request, res: Response) => {
  try {
    const updated = await Campaign.findByIdAndUpdate(req.params.id, req.body, { returnDocument: 'after' });
    res.json(updated);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteCampaign = async (req: Request, res: Response) => {
  try {
    await Campaign.findByIdAndDelete(req.params.id);
    res.status(200).json({ message: 'Campaign deleted' });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// --- CHECK-IN CONTROLLER ---
export const checkInAttendee = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { scannedValue } = req.body;

    if (!scannedValue) {
      return res.status(400).json({ message: 'No scanned value provided' });
    }

    const campaign = await Campaign.findById(id);
    if (!campaign) {
      return res.status(404).json({ message: 'Campaign not found' });
    }

    const recipientIndex = campaign.recipients.findIndex((r: any) => {
      return Object.values(r.data).some(
        (val) => String(val).trim().toLowerCase() === scannedValue.trim().toLowerCase()
      );
    });

    if (recipientIndex === -1) {
      return res.status(404).json({ message: 'Attendee not found. Invalid ticket.' });
    }

    const recipient = campaign.recipients[recipientIndex];

    if (recipient.checkedIn) {
      return res.status(400).json({ 
        message: 'Already checked in', 
        attendee: recipient.data,
        checkedInAt: recipient.checkedInAt
      });
    }

    campaign.recipients[recipientIndex].checkedIn = true;
    campaign.recipients[recipientIndex].checkedInAt = new Date();

    campaign.markModified('recipients');
    await campaign.save();

    res.status(200).json({ 
      message: 'Check-in successful', 
      attendee: recipient.data,
      checkedInAt: campaign.recipients[recipientIndex].checkedInAt
    });

  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// --- RESET CHECK-IN ---
export const resetCheckIn = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({ message: 'Recipient email is required to reset check-in.' });
    }

    const campaign = await Campaign.findById(id);
    if (!campaign) {
      return res.status(404).json({ message: 'Campaign not found' });
    }

    const recipientIndex = campaign.recipients.findIndex((r: any) => {
      return Object.values(r.data).some(
        (val) => String(val).trim().toLowerCase() === email.trim().toLowerCase()
      );
    });

    if (recipientIndex === -1) {
      return res.status(404).json({ message: 'Recipient not found.' });
    }

    campaign.recipients[recipientIndex].checkedIn = false;
    campaign.recipients[recipientIndex].checkedInAt = null;

    campaign.markModified('recipients');
    await campaign.save();

    res.status(200).json({ message: 'Check-in reset successfully', campaign });

  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// --- NEW: RETRY RECIPIENT ---
export const retryRecipient = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({ message: 'Recipient email is required to retry.' });
    }

    const campaign = await Campaign.findById(id);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' });

    // Ensure we have a valid sender account
    const account = await Account.findOne({ email: campaign.senderAccount });
    if (!account || !account.refreshToken) {
      return res.status(400).json({ message: 'Sender account missing or token invalid. Cannot retry.' });
    }

    // Find the recipient
    const recipientIndex = campaign.recipients.findIndex((r: any) => {
      return Object.values(r.data).some(
        (val) => String(val).trim().toLowerCase() === email.trim().toLowerCase()
      );
    });

    if (recipientIndex === -1) {
      return res.status(404).json({ message: 'Recipient not found in this campaign.' });
    }

    const recipient = campaign.recipients[recipientIndex];

    // If the recipient previously failed, decrement the failed counter
    if (recipient.status === 'Failed') {
      campaign.failedCount = Math.max(0, (campaign.failedCount || 0) - 1);
    }

    // Reset the recipient's status
    campaign.recipients[recipientIndex].status = 'Pending';
    campaign.recipients[recipientIndex].error = null;
    
    campaign.markModified('recipients');
    await campaign.save();

    // Re-queue just this single recipient
    await addEmailsToQueue(
      campaign._id.toString(),
      [campaign.recipients[recipientIndex]], // Pass only this specific recipient
      campaign.subject,
      campaign.emailBody,
      account.email,
      account.refreshToken,
      campaign.variableMappings || {}
    );

    res.status(200).json({ success: true, message: 'Recipient re-queued successfully' });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};