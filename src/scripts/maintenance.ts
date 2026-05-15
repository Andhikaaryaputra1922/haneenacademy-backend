import { prisma } from "../prisma.js";
import { uploadRoot } from "../uploads.js";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

/**
 * Server Maintenance Utility
 */
async function runMaintenance() {
  console.log("=== Haneen Academy Server Maintenance ===");
  console.log(`Time: ${new Date().toLocaleString()}`);
  
  // 1. Storage Audit
  const files = fs.readdirSync(uploadRoot);
  let totalSize = 0;
  files.forEach(file => {
    const stats = fs.statSync(path.join(uploadRoot, file));
    totalSize += stats.size;
  });
  
  console.log(`\n[Storage]`);
  console.log(`- Total Files: ${files.length}`);
  console.log(`- Storage Used: ${(totalSize / 1024 / 1024).toFixed(2)} MB`);

  // 2. Database Health
  const userCount = await prisma.user.count();
  const courseCount = await prisma.course.count();
  
  console.log(`\n[Database]`);
  console.log(`- Total Users: ${userCount}`);
  console.log(`- Total Courses: ${courseCount}`);

  console.log("\n[Backup Hint]");
  console.log("Run this command to backup your database:");
  console.log("pg_dump $DATABASE_URL > backup_$(date +%F).sql");

  console.log("\n=== Maintenance Summary Complete ===");
}

runMaintenance().catch(console.error);
