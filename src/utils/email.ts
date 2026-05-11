import nodemailer from "nodemailer";

// Configuration for SMTP (User should update these in .env)
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || "smtp.gmail.com",
  port: parseInt(process.env.SMTP_PORT || "587"),
  secure: process.env.SMTP_SECURE === "true", // true for 465, false for other ports
  auth: {
    user: process.env.SMTP_USER, // your email
    pass: process.env.SMTP_PASS, // your password or app password
  },
});

interface EmailOptions {
  to: string;
  subject: string;
  html: string;
}

export async function sendEmail({ to, subject, html }: EmailOptions) {
  try {
    const info = await transporter.sendMail({
      from: `"Haneen Academy" <${process.env.SMTP_USER}>`,
      to,
      subject,
      html,
    });
    console.log("Email sent: %s", info.messageId);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error("Error sending email:", error);
    return { success: false, error };
  }
}

export function getPaymentSuccessTemplate(userName: string, packageName: string) {
  return `
    <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #e2e8f0; rounded: 15px;">
      <div style="text-align: center; margin-bottom: 30px;">
        <h1 style="color: #8B0000; margin: 0;">Haneen Academy</h1>
        <p style="color: #64748b; font-size: 14px;">Elegance in Learning Arabic</p>
      </div>
      
      <div style="background-color: #f8fafc; padding: 30px; border-radius: 10px; margin-bottom: 30px;">
        <h2 style="color: #1e293b; margin-top: 0;">Pembayaran Berhasil! 🎉</h2>
        <p style="color: #475569; line-height: 1.6;">
          Assalamu'alaikum <strong>${userName}</strong>,
        </p>
        <p style="color: #475569; line-height: 1.6;">
          Alhamdulillah, pembayaran Anda untuk paket <strong>${packageName}</strong> telah berhasil kami konfirmasi.
        </p>
        <p style="color: #475569; line-height: 1.6;">
          Anda sekarang dapat mengakses seluruh materi, kuis, dan tugas yang ada di dalam paket tersebut melalui dashboard siswa Anda.
        </p>
        
        <div style="text-align: center; margin-top: 30px;">
          <a href="${process.env.FRONTEND_URL || 'http://localhost:3000'}/student" 
             style="background-color: #8B0000; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; display: inline-block;">
            Buka Dashboard Sekarang
          </a>
        </div>
      </div>
      
      <div style="color: #94a3b8; font-size: 12px; text-align: center;">
        <p>Jika Anda memiliki pertanyaan, hubungi kami melalui WhatsApp Support.</p>
        <p>© 2026 Haneen Academy. All rights reserved.</p>
      </div>
    </div>
  `;
}
