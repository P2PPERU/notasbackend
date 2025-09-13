// src/routes/color.routes.js
const router = require('express').Router();
const {
  addPlayerColor,
  getPlayerColors,
  createColorTemplate,
  getColorTemplates,
  applyTemplateToPlayers,
  removePlayerColor
} = require('../controllers/color.controller');

// Player colors
router.post('/players', addPlayerColor);              
router.get('/players', getPlayerColors);              
router.delete('/players/:id', removePlayerColor);     

// Color templates
router.post('/templates', createColorTemplate);       
router.get('/templates', getColorTemplates);          
router.post('/templates/:id/apply', applyTemplateToPlayers);

module.exports = router;