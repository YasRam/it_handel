const config = require('../config');

/**
 * Optional e-mail for ticket notifications (SMTP, e.g. Brevo, Gmail app password, Outlook).
 * Off unless SMTP_HOST and MAIL_FROM are set. Mails are short, in English and Arabic,
 * and link back to the app; no ticket content beyond the title is sent.
 */
let transport = null;
const enabled = () => !!(config.smtp.host && config.smtp.from) && !config.isTest;

function getTransport() {
  if (!transport) {
    const nodemailer = require('nodemailer');
    transport = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    });
  }
  return transport;
}

const SUBJECTS = {
  new_ticket: ['New ticket', 'تذكرة جديدة'],
  assigned: ['Ticket assigned to you', 'تم تعيين تذكرة لك'],
  comment: ['New reply', 'رد جديد'],
  status: ['Status changed', 'تغيرت الحالة'],
  approval: ['Change waiting for approval', 'تغيير في انتظار الموافقة'],
  approval_result: ['Change approval decided', 'تم البت في الموافقة'],
  overdue: ['Ticket is overdue', 'التذكرة متأخرة'],
  merged: ['Ticket merged', 'تم دمج التذكرة'],
};

async function sendTicketMail(to, kind, data) {
  const [en, ar] = SUBJECTS[kind] || ['Ticket update', 'تحديث على تذكرة'];
  const link = config.publicUrl ? `${config.publicUrl}/?ticket=${parseInt(data.number.slice(3), 10)}` : '';
  const lines = [
    `${en}: [${data.number}] ${data.title}`,
    data.status ? `Status / الحالة: ${data.status}` : null,
    `${ar}: [${data.number}] ${data.title}`,
    link ? `\n${link}` : null,
    '\nReply to this e-mail to add a comment (when e-mail replies are set up).',
  ].filter(Boolean);
  await getTransport().sendMail({
    from: config.smtp.from,
    to,
    subject: `[${data.number}] ${en} / ${ar}: ${data.title}`.slice(0, 250),
    text: lines.join('\n'),
  });
}

async function sendPasswordResetMail(to, link, minutes) {
  await getTransport().sendMail({
    from: config.smtp.from,
    to,
    subject: 'Reset your password / إعادة تعيين كلمة المرور',
    text: [
      `Open this link to choose a new password. It works once and expires in ${minutes} minutes.`,
      `افتح هذا الرابط لاختيار كلمة مرور جديدة. يعمل مرة واحدة وتنتهي صلاحيته خلال ${minutes} دقيقة.`,
      `\n${link}`,
      '\nIf you did not ask for this, ignore this e-mail.',
    ].join('\n'),
  });
}

module.exports = { enabled, sendTicketMail, sendPasswordResetMail };
