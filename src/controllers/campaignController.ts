import { Request, Response } from 'express';
import Campaign from '../models/Campaign';
import Account from '../models/Account';
import { addEmailsToQueue, emailQueue, queueEvents } from '../services/queueService';

import SystemSettings from '../models/SystemSettings'; // <-- NEW IMPORT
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
    const { recipients, senderAccount } = req.body; 

    const campaign = await Campaign.findById(id);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' });

    campaign.recipients.push(...recipients);
    campaign.status = 'Sending';
    await campaign.save();

    // Use the newly selected sender account, or fallback to the campaign's original account
    const targetSenderEmail = senderAccount || campaign.senderAccount;
    const account = await Account.findOne({ email: targetSenderEmail });
    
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
      return res.status(400).json({ message: `Sender account (${targetSenderEmail}) missing or token invalid. Cannot queue emails.` });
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

// --- SINGLE QUEUE RETRY RECIPIENT ---
export const retryRecipient = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({ message: 'Recipient email is required to retry.' });
    }

    const campaign = await Campaign.findById(id);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' });

    const account = await Account.findOne({ email: campaign.senderAccount });
    if (!account || !account.refreshToken) {
      return res.status(400).json({ message: 'Sender account missing or token invalid. Cannot retry.' });
    }

    const recipientIndex = campaign.recipients.findIndex((r: any) => {
      return Object.values(r.data).some(
        (val) => String(val).trim().toLowerCase() === email.trim().toLowerCase()
      );
    });

    if (recipientIndex === -1) {
      return res.status(404).json({ message: 'Recipient not found in this campaign.' });
    }

    const recipient = campaign.recipients[recipientIndex];

    if (recipient.status === 'Failed') {
      campaign.failedCount = Math.max(0, (campaign.failedCount || 0) - 1);
    }

    campaign.recipients[recipientIndex].status = 'Pending';
    campaign.recipients[recipientIndex].error = null;
    
    campaign.markModified('recipients');
    await campaign.save();

    await addEmailsToQueue(
      campaign._id.toString(),
      [campaign.recipients[recipientIndex]], 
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

// --- SINGLE SEND MANUALLY (BYPASS QUEUE WAIT) ---
export const sendManualEmail = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({ message: 'Recipient email is required.' });
    }

    const campaign = await Campaign.findById(id);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' });

    const account = await Account.findOne({ email: campaign.senderAccount });
    if (!account || !account.refreshToken) {
      return res.status(400).json({ message: 'Sender account missing or token invalid. Cannot send.' });
    }

    const recipientIndex = campaign.recipients.findIndex((r: any) => {
      return Object.values(r.data).some(
        (val) => String(val).trim().toLowerCase() === email.trim().toLowerCase()
      );
    });

    if (recipientIndex === -1) {
      return res.status(404).json({ message: 'Recipient not found in this campaign.' });
    }

    const recipient = campaign.recipients[recipientIndex];

    if (recipient.status === 'Failed') {
      campaign.failedCount = Math.max(0, (campaign.failedCount || 0) - 1);
    }
    campaign.recipients[recipientIndex].status = 'Pending';
    campaign.recipients[recipientIndex].error = null;
    campaign.markModified('recipients');
    await campaign.save();

    const jobData = {
      recipientData: recipient.data,
      subject: campaign.subject,
      body: campaign.emailBody,
      senderEmail: account.email,
      refreshToken: account.refreshToken,
      campaignId: campaign._id.toString(),
      variableMappings: campaign.variableMappings || {},
    };

    const job = await emailQueue.add('email-sending', jobData, {
      priority: 1, 
      attempts: 1, 
    });

    try {
      await job.waitUntilFinished(queueEvents);
      
      const updatedCampaign = await Campaign.findById(id);
      res.status(200).json({ success: true, message: 'Email sent manually!', campaign: updatedCampaign });
    } catch (jobError: any) {
      const updatedCampaign = await Campaign.findById(id);
      res.status(500).json({ 
        message: jobError.message || 'Worker failed to send email.', 
        campaign: updatedCampaign 
      });
    }

  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

// --- BULK QUEUE RETRY ---
export const bulkRetryRecipients = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { emails } = req.body; // Array of strings

    if (!emails || !Array.isArray(emails) || emails.length === 0) {
      return res.status(400).json({ message: 'No emails provided.' });
    }

    const campaign = await Campaign.findById(id);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' });

    const account = await Account.findOne({ email: campaign.senderAccount });
    if (!account || !account.refreshToken) {
      return res.status(400).json({ message: 'Sender account missing or token invalid.' });
    }

    const recipientsToQueue: any[] = [];
    let removedFailedCount = 0;

    emails.forEach(email => {
      const index = campaign.recipients.findIndex((r: any) => 
        Object.values(r.data).some((val) => String(val).trim().toLowerCase() === email.trim().toLowerCase())
      );
      
      if (index !== -1) {
        const recipient = campaign.recipients[index];
        // Only queue if it's Pending or Failed
        if (recipient.status === 'Pending' || recipient.status === 'Failed' || !recipient.status) {
          if (recipient.status === 'Failed') removedFailedCount++;
          campaign.recipients[index].status = 'Pending';
          campaign.recipients[index].error = null;
          recipientsToQueue.push(campaign.recipients[index]);
        }
      }
    });

    if (recipientsToQueue.length === 0) {
      return res.status(400).json({ message: 'No valid pending or failed recipients selected.' });
    }

    campaign.failedCount = Math.max(0, (campaign.failedCount || 0) - removedFailedCount);
    campaign.markModified('recipients');
    await campaign.save();

    await addEmailsToQueue(
      campaign._id.toString(),
      recipientsToQueue,
      campaign.subject,
      campaign.emailBody,
      account.email,
      account.refreshToken,
      campaign.variableMappings || {}
    );

    res.status(200).json({ success: true, message: `Queued ${recipientsToQueue.length} emails.` });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};
export const getSystemSettings = async (req: Request, res: Response) => {
  try {
    let settings = await SystemSettings.findOne();
    if (!settings) {
      // Create default settings if none exist
      settings = await SystemSettings.create({ batchSize: 25, intervalSeconds: 30, isGloballyPaused: false });
    }
    res.json(settings);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const updateSystemSettings = async (req: Request, res: Response) => {
  try {
    const { batchSize, intervalSeconds } = req.body;
    let settings = await SystemSettings.findOne();
    if (!settings) settings = new SystemSettings();
    
    if (batchSize !== undefined) settings.batchSize = batchSize;
    if (intervalSeconds !== undefined) settings.intervalSeconds = intervalSeconds;
    
    await settings.save();
    res.json(settings);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const toggleQueueStatus = async (req: Request, res: Response) => {
  try {
    const { pause } = req.body; // boolean
    
    let settings = await SystemSettings.findOne();
    if (!settings) settings = new SystemSettings();
    
    settings.isGloballyPaused = pause;
    await settings.save();

    if (pause) {
      await emailQueue.pause(); // Pauses BullMQ globally
      await Campaign.updateMany({ status: 'Sending' }, { status: 'Paused' });
    } else {
      await emailQueue.resume(); // Resumes BullMQ globally
      await Campaign.updateMany({ status: 'Paused' }, { status: 'Sending' });
    }

    res.json({ success: true, isGloballyPaused: pause });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};
// --- BULK SEND MANUALLY (HIGH PRIORITY) ---
export const bulkSendManual = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { emails } = req.body;

    if (!emails || !Array.isArray(emails) || emails.length === 0) {
      return res.status(400).json({ message: 'No emails provided.' });
    }

    const campaign = await Campaign.findById(id);
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' });

    const account = await Account.findOne({ email: campaign.senderAccount });
    if (!account || !account.refreshToken) {
      return res.status(400).json({ message: 'Sender account missing or token invalid.' });
    }

    const jobsToAdd: any[] = [];
    let removedFailedCount = 0;

    emails.forEach(email => {
      const index = campaign.recipients.findIndex((r: any) => 
        Object.values(r.data).some((val) => String(val).trim().toLowerCase() === email.trim().toLowerCase())
      );
      
      if (index !== -1) {
        const recipient = campaign.recipients[index];
        if (recipient.status === 'Pending' || recipient.status === 'Failed' || !recipient.status) {
          if (recipient.status === 'Failed') removedFailedCount++;
          campaign.recipients[index].status = 'Pending';
          campaign.recipients[index].error = null;

          jobsToAdd.push({
            name: `send-email-${campaign._id}`,
            data: {
              recipientData: recipient.data,
              subject: campaign.subject,
              body: campaign.emailBody,
              senderEmail: account.email,
              refreshToken: account.refreshToken,
              campaignId: campaign._id.toString(),
              variableMappings: campaign.variableMappings || {},
            },
            opts: {
              priority: 1, // High Priority
              attempts: 1,
            },
          });
        }
      }
    });

    if (jobsToAdd.length === 0) {
      return res.status(400).json({ message: 'No valid pending or failed recipients selected.' });
    }

    campaign.failedCount = Math.max(0, (campaign.failedCount || 0) - removedFailedCount);
    campaign.markModified('recipients');
    await campaign.save();

    await emailQueue.addBulk(jobsToAdd);

    res.status(200).json({ success: true, message: `Sending ${jobsToAdd.length} emails immediately.` });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};