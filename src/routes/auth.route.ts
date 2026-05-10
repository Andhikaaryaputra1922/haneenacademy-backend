import { Router } from "express";
import { login } from "../controllers/auth.controller.js";

const router = Router();

// Pastikan ini POST dan menggunakan fungsi login
router.post("/login", login); 

export default router;
