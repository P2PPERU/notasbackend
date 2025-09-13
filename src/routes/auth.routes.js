// src/routes/auth.routes.js
const router = require('express').Router();
const { register, login, refreshToken } = require('../controllers/auth.controller');
const { verifyToken } = require('../middleware/auth.middleware');

router.post('/register', register);
router.post('/login', login);
router.post('/refresh', verifyToken, refreshToken);

module.exports = router;