import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

const BREVO_API_KEY = process.env.BREVO_API_KEY;
const BREVO_EMAIL_URL = 'https://api.brevo.com/v3/smtp/email';
const BREVO_SMS_URL = 'https://api.brevo.com/v3/transactionalSMS/send';
const SITE_URL = process.env.SITE_URL || 'https://labochecksaude.com';

// Email Template Generator (Based on communication_templates.md)
const generateEmailHtml = (clientName, title, message, buttonText = "Aceder ao Portal", buttonUrl = SITE_URL) => {
    const logoUrl = `${SITE_URL}/logo-labocheck.png`;

    return `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <style>
            body { font-family: 'Segoe UI', Arial, sans-serif; line-height: 1.6; color: #333; margin: 0; padding: 0; background-color: #f4f7f9; }
            .container { max-width: 600px; margin: 20px auto; background: #ffffff; border: 1px solid #e1e8ed; }
            .header { padding: 40px 20px; text-align: center; border-bottom: 4px solid #2563eb; background: #fff; }
            .logo { max-width: 180px; height: auto; }
            .content { padding: 40px; }
            .footer { background-color: #111827; color: #9ca3af; padding: 30px; text-align: center; font-size: 12px; }
            .button { display: inline-block; padding: 15px 30px; background-color: #2563eb; color: #ffffff !important; text-decoration: none; font-weight: bold; text-transform: uppercase; letter-spacing: 1px; margin-top: 25px; border-radius: 4px; }
            h1 { color: #111827; font-size: 24px; font-weight: 800; margin-bottom: 20px; text-transform: uppercase; }
            .details-box { background-color: #f8fafc; border: 1px solid #e2e8f0; padding: 25px; margin-top: 20px; text-align: left; }
            p { color: #4b5563; margin-bottom: 15px; }
        </style>
    </head>
    <body>
        <div class="container">
            <div class="header">
                <img src="${logoUrl}" alt="LaboCheck" class="logo">
            </div>
            <div class="content">
                <h1>${title}</h1>
                <p>Olá, <strong>${clientName}</strong>.</p>
                <div class="details-box">
                    <p>${message.replace(/\n/g, '<br>')}</p>
                </div>
                ${buttonText && buttonUrl ? `<a href="${buttonUrl}" class="button">${buttonText}</a>` : ''}
            </div>
            <div class="footer">
                <p style="color: #ffffff; font-weight: bold; margin-bottom: 5px;">LaboCheck - Centro Médico de Excelência</p>
                <p>Saurimo, Lunda Sul | Telefone: +244 936 909 060</p>
            </div>
        </div>
    </body>
    </html>`;
};

// Helper for professional SMS content
const generateSmsContent = (clientName, message) => {
    const raw = `LaboCheck: Ola ${clientName}, ${message}`;
    return raw.substring(0, 160); // SMS limit
};

// Initialize Supabase
const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

// Helper for Brevo API calls
const callBrevo = async (url, payload) => {
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'accept': 'application/json',
            'api-key': BREVO_API_KEY,
            'content-type': 'application/json'
        },
        body: JSON.stringify(payload)
    });

    if (!response.ok) {
        const error = await response.json();
        throw new Error(JSON.stringify(error));
    }

    return await response.json();
};

// Helper for logging messages to Supabase
const logMessage = async (logData) => {
    try {
        await supabase.from('message_logs').insert([logData]);
    } catch (error) {
        console.error('Error logging message:', error.message);
    }
};

// Professional Bulk Messaging API
app.post('/api/bulk-message', async (req, res) => {
    const { message, type, subject, recipients, senderName } = req.body;

    if (!recipients || !recipients.length) {
        return res.status(400).json({ error: 'Nenhum destinatário selecionado' });
    }

    try {
        const results = [];
        const finalSenderName = (senderName || process.env.SENDER_NAME || 'LaboCheck');

        if (type === 'email') {
            for (const recipient of recipients) {
                if (!recipient.email) continue;

                // Replace placeholders
                const personalizedMessage = message.replace(/{{nome}}/g, recipient.name);
                const personalizedSubject = (subject || 'Informativo LaboCheck').replace(/{{nome}}/g, recipient.name);

                const payload = {
                    sender: {
                        name: finalSenderName,
                        email: process.env.SENDER_EMAIL
                    },
                    to: [{
                        email: recipient.email,
                        name: recipient.name
                    }],
                    subject: personalizedSubject,
                    htmlContent: generateEmailHtml(
                        recipient.name,
                        personalizedSubject,
                        personalizedMessage
                    )
                };

                let logStatus = 'sent';
                let errorMsg = null;

                try {
                    await callBrevo(BREVO_EMAIL_URL, payload);
                } catch (err) {
                    logStatus = 'failed';
                    errorMsg = err.message;
                }

                await logMessage({
                    client_id: recipient.id,
                    client_name: recipient.name,
                    type: 'email',
                    subject: personalizedSubject,
                    content: personalizedMessage,
                    sender_name: finalSenderName,
                    status: logStatus,
                    error_message: errorMsg
                });

                results.push({ email: recipient.email, status: logStatus });
            }
        } else if (type === 'sms') {
            for (const recipient of recipients) {
                if (!recipient.phone) continue;

                // Replace placeholders
                const personalizedMessage = message.replace(/{{nome}}/g, recipient.name);
                const finalSmsContent = generateSmsContent(recipient.name, personalizedMessage);

                const cleanPhone = recipient.phone.replace(/\D/g, '');
                const payload = {
                    sender: finalSenderName.substring(0, 11),
                    recipient: cleanPhone,
                    content: finalSmsContent,
                    type: 'transactional'
                };

                let logStatus = 'sent';
                let errorMsg = null;

                try {
                    await callBrevo(BREVO_SMS_URL, payload);
                } catch (err) {
                    logStatus = 'failed';
                    errorMsg = err.message;
                }

                await logMessage({
                    client_id: recipient.id,
                    client_name: recipient.name,
                    type: 'sms',
                    content: finalSmsContent,
                    sender_name: finalSenderName,
                    status: logStatus,
                    error_message: errorMsg
                });

                results.push({ phone: recipient.phone, status: logStatus });
            }
        }

        res.status(200).json({ success: true, processed: results.length, details: results });
    } catch (error) {
        console.error('Core Error:', error.message);
        res.status(500).json({ error: 'Erro crítico ao processar envio', details: error.message });
    }
});

// Fetch Message History
app.get('/api/message-history', async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('message_logs')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(100);

        if (error) throw error;
        res.status(200).json({ logs: data });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Appointment Confirmation Automated Notification (Supabase Webhook)
app.post('/api/notifications/appointment-confirmed', async (req, res) => {
    const { record } = req.body;

    if (!record || record.status !== 'confirmed') {
        return res.status(200).json({ success: true, message: 'Status não é confirmado. Ignorado.' });
    }

    try {
        // Use data directly from the appointment record
        const clientName = record.name;
        const clientEmail = record.email;
        const clientPhone = record.phone;
        const serviceName = record.service || 'Consulta';

        if (!clientName) throw new Error('Nome do cliente não encontrado no registro');

        const dateStr = new Date(record.date).toLocaleDateString('pt-BR', {
            day: '2-digit', month: '2-digit', year: 'numeric'
        });
        const timeStr = new Date(record.date).toLocaleTimeString('pt-BR', {
            hour: '2-digit', minute: '2-digit'
        });

        const smsMsg = `LaboCheck: Ola ${clientName}, seu agendamento de ${serviceName} esta confirmado para ${dateStr} as ${timeStr}. Chegar 15min antes.`;
        const emailMsg = `Seu agendamento para <strong>${serviceName}</strong> foi realizado com sucesso.\n\nData: ${dateStr}\nHorário: ${timeStr}\nLocal: Saurimo, Lunda Sul.`;

        const senderName = process.env.SENDER_NAME || 'LaboCheck';

        // Notify via SMS
        if (clientPhone) {
            const cleanPhone = clientPhone.replace(/\D/g, '');
            try {
                await callBrevo(BREVO_SMS_URL, {
                    sender: senderName.substring(0, 11),
                    recipient: cleanPhone,
                    content: smsMsg,
                    type: 'transactional'
                });
                await logMessage({
                    client_name: clientName,
                    type: 'sms',
                    content: smsMsg,
                    sender_name: senderName,
                    status: 'sent'
                });
            } catch (err) {
                await logMessage({
                    client_name: clientName,
                    type: 'sms',
                    content: smsMsg,
                    sender_name: senderName,
                    status: 'failed',
                    error_message: err.message
                });
            }
        }

        // Notify via Email
        if (clientEmail) {
            try {
                await callBrevo(BREVO_EMAIL_URL, {
                    sender: { name: senderName, email: process.env.SENDER_EMAIL },
                    to: [{ email: clientEmail, name: clientName }],
                    subject: 'Agendamento Confirmado - LaboCheck',
                    htmlContent: generateEmailHtml(
                        clientName,
                        'Agendamento Confirmado',
                        emailMsg,
                        'Ver Meus Agendamentos',
                        `${SITE_URL}/my-appointments`
                    )
                });
                await logMessage({
                    client_name: clientName,
                    type: 'email',
                    subject: 'Agendamento Confirmado',
                    content: emailMsg,
                    sender_name: senderName,
                    status: 'sent'
                });
            } catch (err) {
                await logMessage({
                    client_name: clientName,
                    type: 'email',
                    subject: 'Agendamento Confirmado',
                    content: emailMsg,
                    sender_name: senderName,
                    status: 'failed',
                    error_message: err.message
                });
            }
        }

        res.status(200).json({ success: true, message: 'Notificações processadas' });
    } catch (error) {
        console.error('Notification Error:', error.message);
        res.status(500).json({ error: 'Falha ao processar notificação automática', details: error.message });
    }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
    console.log(`\n🚀 Servidor de Integração LaboCheck rodando na porta ${PORT}`);
    console.log(`📅 Sistema de Log e Histórico ATIVADO.\n`);
});
