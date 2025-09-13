// src/routes/player.routes.js
const router = require('express').Router();
const {
  createPlayer,
  getMyPlayers,
  getPlayer,
  updatePlayer,
  searchPlayers,
  deletePlayer
} = require('../controllers/player.controller');

// Rutas de jugadores
router.post('/', createPlayer);                // Crear jugador
router.get('/', getMyPlayers);                 // Listar mis jugadores
router.get('/search', searchPlayers);          // Buscar (autocomplete)
router.get('/:id', getPlayer);                 // Ver jugador específico
router.patch('/:id', updatePlayer);            // Actualizar jugador
router.delete('/:id', deletePlayer);           // Eliminar jugador

module.exports = router;