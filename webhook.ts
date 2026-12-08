import express from 'express';
import dotenv from 'dotenv';
import { leasingRouter } from './leasing-intake';
import { typeformWebhookRouter } from './leasing-offers';

dotenv.config();

const app = express();
app.use(
  express.json({
    limit: '1mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

// Typeform Leasing-Formular Webhook -> legt neue Angebots-Entwuerfe im Side-Panel an
app.use('/webhook/typeform', typeformWebhookRouter);

// Chrome-Erweiterung: Side-Panel (Angebote erstellen) + Popup ("An Xentral senden")
app.use('/leasing', leasingRouter);

// Alter Jobrad-/Tag-Cronjob ist abgeschaltet (laeuft jetzt komplett ueber die Chrome-Erweiterung)
app.post('/webhook/jobrad', (_req, res) => {
  res.status(410).json({ message: 'Jobrad-API-Sync und Tag-Workflows sind deaktiviert. Aufträge werden über die Chrome-Erweiterung übertragen.' });
});

// Health-Check für Railway
app.get('/', (_req, res) => {
  res.status(200).send('Clayton Leasing Intake Service is running');
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`Clayton Leasing Intake Service running on port ${PORT}`);
});
