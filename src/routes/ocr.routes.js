// src/routes/ocr.routes.js
const router = require('express').Router();
const { 
  upload,
  processScreenshot
} = require('../controllers/ocr.controller');

// Rutas de OCR
router.post('/process', upload, processScreenshot);

module.exports = router;