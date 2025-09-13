const router = require('express').Router();
const {
  upload,
  processTextImport,
  processExcelImport,
  createSuggestedPlayers,
  getImportStats
} = require('../controllers/import.controller');

router.post('/text', processTextImport);              
router.post('/excel', upload, processExcelImport);    
router.post('/create-suggested', createSuggestedPlayers);
router.get('/stats', getImportStats);                 

module.exports = router;