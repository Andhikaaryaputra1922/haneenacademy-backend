import "dotenv/config";
import { sendEmail, getPaymentSuccessTemplate } from "./utils/email.js";

async function test() {
  console.log("--- Testing Email Functionality ---");
  console.log("Using SMTP_USER:", process.env.SMTP_USER);
  
  if (!process.env.SMTP_USER || process.env.SMTP_USER.includes("your-email")) {
    console.error("ERROR: Please update SMTP_USER and SMTP_PASS in backend/.env before running this test.");
    process.exit(1);
  }

  const result = await sendEmail({
    to: process.env.SMTP_USER, // Send to self for testing
    subject: "Haneen Academy - Test Email Notification",
    html: getPaymentSuccessTemplate("User Pengetesan", "Paket Premium Bahasa Arab")
  });

  if (result.success) {
    console.log("SUCCESS: Email sent successfully! Check your inbox (or spam folder).");
  } else {
    console.error("FAILED: Could not send email.", result.error);
  }
}

test();
