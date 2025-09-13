// src/routes/note.routes.js
const router = require('express').Router();
const {
  createNote,
  getPlayerNotes,
  updateNote,
  deleteNote,
  toggleNoteConfirmation,
  getMyRecentNotes
} = require('../controllers/note.controller');

// Rutas de notas
router.post('/', createNote);                          // Crear nota
router.get('/recent', getMyRecentNotes);               // Mis notas recientes
router.get('/player/:playerId', getPlayerNotes);       // Notas de un jugador
router.patch('/:id', updateNote);                      // Actualizar nota
router.delete('/:id', deleteNote);                     // Eliminar nota
router.post('/:id/confirm', toggleNoteConfirmation);   // Confirmar/desconfirmar

module.exports = router;