// src/controllers/ocr.controller.js (VERSIÓN CORREGIDA)
const { PrismaClient } = require('@prisma/client');
const multer = require('multer');
const sharp = require('sharp');
const Tesseract = require('tesseract.js');
const path = require('path');
const fs = require('fs').promises;
const prisma = new PrismaClient();

// Configurar multer para subida de archivos
const storage = multer.memoryStorage();
const upload = multer({
  storage: storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB max
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = /jpeg|jpg|png|gif/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype);

    if (mimetype && extname) {
      return cb(null, true);
    } else {
      cb(new Error('Solo se permiten imágenes'));
    }
  }
}).single('screenshot');

// Procesar screenshot y extraer nicks
const processScreenshot = async (req, res) => {
  try {
    const userId = req.user.id;
    
    if (!req.file) {
      return res.status(400).json({ error: 'No se proporcionó imagen' });
    }

    // Procesar imagen con Sharp para mejorar la calidad del OCR
    const processedImage = await sharp(req.file.buffer)
      .resize(1920, undefined, { 
        withoutEnlargement: true,
        fit: 'inside' 
      })
      .grayscale()
      .normalize()
      .sharpen()
      .toBuffer();

    // Ejecutar OCR con Tesseract
    console.log('Iniciando OCR...');
    const { data: { text, confidence } } = await Tesseract.recognize(
      processedImage,
      'eng', // Solo inglés por ahora
      {
        logger: m => console.log(m)
      }
    );

    console.log('Texto detectado:', text);
    console.log('Confianza:', confidence);

    // Extraer nicks del layout de WPT
    const detectedNicks = extractWPTNicks(text);
    
    // Buscar o crear jugadores
    const players = [];
    for (const nick of detectedNicks) {
      const nickNormalized = nick.toLowerCase().replace(/\s+/g, '');
      
      let player = await prisma.player.findFirst({
        where: {
          OR: [
            { nick: nick },
            { nickNormalized: nickNormalized }
          ],
          createdById: userId
        },
        include: {
          _count: {
            select: { notes: true }
          }
        }
      });

      if (!player) {
        player = {
          nick,
          nickNormalized,
          isNew: true,
          suggested: true
        };
      }
      
      players.push(player);
    }

    res.json({
      success: true,
      confidence,
      detectedNicks,
      players,
      message: `Se detectaron ${detectedNicks.length} posibles jugadores`
    });

  } catch (error) {
    console.error('Error processing screenshot:', error);
    res.status(500).json({ 
      error: 'Error al procesar imagen',
      details: error.message 
    });
  }
};

// Extraer nicks del layout de WPT
function extractWPTNicks(text) {
  const nicks = [];
  const lines = text.split('\n').filter(line => line.trim());
  
  for (const line of lines) {
    // Buscar patrones tipo "Nick $XX.XX"
    const stackPattern = /^(.+?)\s*\$\s*[\d,]+\.?\d*/;
    const match = line.match(stackPattern);
    
    if (match) {
      let potentialNick = match[1].trim();
      
      // Limpiar caracteres de UI
      potentialNick = potentialNick
        .replace(/JACKPOT/gi, '')
        .replace(/Total pot/gi, '')
        .replace(/Dealer/gi, '')
        .trim();
      
      if (potentialNick.length >= 1 && 
          potentialNick.length <= 20 && 
          !nicks.includes(potentialNick)) {
        nicks.push(potentialNick);
      }
    }
  }
  
  // También buscar palabras que parecen nicks
  const allWords = text.match(/\b[\w\d_]+\b/g) || [];
  for (const word of allWords) {
    if (word.length >= 3 && 
        word.length <= 20 && 
        !isCommonWord(word) &&
        !nicks.includes(word)) {
      // Verificar si tiene estructura de nick
      if (/^[A-Za-z][\w\d_]*$/.test(word)) {
        nicks.push(word);
      }
    }
  }
  
  return [...new Set(nicks)].slice(0, 9); // Máximo 9 jugadores únicos
}

// Verificar si es una palabra común del juego
function isCommonWord(word) {
  const excludedWords = [
    'fold', 'call', 'raise', 'check', 'bet', 'all', 'in',
    'pot', 'flop', 'turn', 'river', 'dealer', 'button',
    'small', 'blind', 'big', 'ante', 'player', 'total',
    'jackpot', 'winner', 'chips', 'stack', 'seat'
  ];
  
  return excludedWords.includes(word.toLowerCase());
}

// Obtener siguiente posición de mesa disponible
async function getNextTablePosition(userId) {
  const activeTables = await prisma.table.count({
    where: {
      userId,
      isActive: true
    }
  });
  
  if (activeTables >= 4) {
    const oldestTable = await prisma.table.findFirst({
      where: {
        userId,
        isActive: true
      },
      orderBy: {
        createdAt: 'asc'
      }
    });
    
    if (oldestTable) {
      await prisma.table.update({
        where: { id: oldestTable.id },
        data: { isActive: false }
      });
    }
    
    return oldestTable?.position || 1;
  }
  
  return activeTables + 1;
}

module.exports = {
  upload,
  processScreenshot
};