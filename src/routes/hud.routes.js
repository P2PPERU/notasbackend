const router = require('express').Router();
const {
  getTablePlayers,
  updateTablePlayers,
  getHUDConfig,
  updateHUDConfig,
  createTable,
  getActiveTables,
  deleteTable
} = require('../controllers/hud.controller');

router.get('/table/:id/players', getTablePlayers);    
router.post('/table/:id/update', updateTablePlayers);
router.get('/config', getHUDConfig);                  
router.put('/config', updateHUDConfig);               
router.post('/tables', createTable);                  
router.get('/tables', getActiveTables);               
router.delete('/tables/:id', deleteTable);           

module.exports = router;