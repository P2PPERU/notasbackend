// src/routes/group.routes.js
const router = require('express').Router();
const {
  createGroup,
  joinGroup,
  getMyGroups,
  getGroup,
  getGroupNotes,
  leaveGroup
} = require('../controllers/group.controller');

router.post('/', createGroup);                    // Crear grupo
router.post('/join', joinGroup);                  // Unirse con código
router.get('/', getMyGroups);                     // Listar mis grupos
router.get('/:id', getGroup);                     // Detalle del grupo
router.get('/:id/notes', getGroupNotes);          // Notas del grupo
router.delete('/:id/leave', leaveGroup);          // Salir del grupo

module.exports = router;