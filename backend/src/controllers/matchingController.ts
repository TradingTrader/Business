import { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// Función para calcular compatibilidad entre usuarios
function calculateCompatibilityScore(currentUser: any, otherUser: any): number {
  let score = 0;
  
  // Compatibilidad por ofertas vs necesidades (peso: 40%)
  const currentOffers = Array.isArray(currentUser.offers) ? currentUser.offers : JSON.parse(currentUser.offers || '[]');
  const currentNeeds = Array.isArray(currentUser.needs) ? currentUser.needs : JSON.parse(currentUser.needs || '[]');
  const otherOffers = Array.isArray(otherUser.offers) ? otherUser.offers : JSON.parse(otherUser.offers || '[]');
  const otherNeeds = Array.isArray(otherUser.needs) ? otherUser.needs : JSON.parse(otherUser.needs || '[]');

  // Lo que yo ofrezco vs lo que el otro necesita
  const myOffersMatchTheirNeeds = currentOffers.filter((offer: string) =>
    otherNeeds.some((need: string) => 
      offer.toLowerCase().includes(need.toLowerCase()) || 
      need.toLowerCase().includes(offer.toLowerCase())
    )
  ).length;

  // Lo que el otro ofrece vs lo que yo necesito
  const theirOffersMatchMyNeeds = otherOffers.filter((offer: string) =>
    currentNeeds.some((need: string) => 
      offer.toLowerCase().includes(need.toLowerCase()) || 
      need.toLowerCase().includes(offer.toLowerCase())
    )
  ).length;

  score += (myOffersMatchTheirNeeds + theirOffersMatchMyNeeds) * 20; // Máximo 40 puntos

  // Compatibilidad por sector (peso: 30%)
  if (currentUser.sector && otherUser.sector) {
    if (currentUser.sector.toLowerCase() === otherUser.sector.toLowerCase()) {
      score += 30; // Mismo sector = +30 puntos
    } else if (
      currentUser.sector.toLowerCase().includes(otherUser.sector.toLowerCase()) ||
      otherUser.sector.toLowerCase().includes(currentUser.sector.toLowerCase())
    ) {
      score += 15; // Sectores relacionados = +15 puntos
    }
  }

  // Proximidad geográfica (peso: 20%)
  if (currentUser.location && otherUser.location) {
    if (currentUser.location.toLowerCase() === otherUser.location.toLowerCase()) {
      score += 20; // Misma ubicación = +20 puntos
    } else if (
      currentUser.location.toLowerCase().includes(otherUser.location.toLowerCase()) ||
      otherUser.location.toLowerCase().includes(currentUser.location.toLowerCase())
    ) {
      score += 10; // Ubicaciones cercanas = +10 puntos
    }
  }

  // Bonus por tener información completa (peso: 10%)
  const currentUserCompleteness = [
    currentUser.description,
    currentUser.company,
    currentUser.website,
    currentOffers.length > 0,
    currentNeeds.length > 0
  ].filter(Boolean).length;

  const otherUserCompleteness = [
    otherUser.description,
    otherUser.company,
    otherUser.website,
    otherOffers.length > 0,
    otherNeeds.length > 0
  ].filter(Boolean).length;

  score += (currentUserCompleteness + otherUserCompleteness); // Máximo 10 puntos

  return Math.min(score, 100); // Máximo 100 puntos
}

export const findMatches = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { limit = 10, minScore = 10 } = req.query;

    // Obtener usuario actual
    const currentUser = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        company: true,
        sector: true,
        description: true,
        offers: true,
        needs: true,
        location: true,
        website: true,
        linkedinUrl: true,
        avatar: true
      }
    });

    if (!currentUser) {
      return res.status(404).json({ message: 'Usuario no encontrado' });
    }

    // Obtener conexiones existentes para excluirlas
    const existingConnections = await prisma.connection.findMany({
      where: {
        OR: [
          { senderId: userId },
          { receiverId: userId }
        ]
      },
      select: {
        senderId: true,
        receiverId: true
      }
    });

    const connectedUserIds = existingConnections.map(conn => 
      conn.senderId === userId ? conn.receiverId : conn.senderId
    );

    // Obtener todos los otros usuarios (excluyendo al actual y conectados)
    const otherUsers = await prisma.user.findMany({
      where: {
        id: {
          not: userId,
          notIn: connectedUserIds
        }
      },
      select: {
        id: true,
        name: true,
        company: true,
        sector: true,
        description: true,
        offers: true,
        needs: true,
        location: true,
        website: true,
        linkedinUrl: true,
        avatar: true,
        verified: true,
        createdAt: true
      }
    });

    // Calcular scores y crear matches
    const matches = otherUsers
      .map(user => ({
        user,
        score: calculateCompatibilityScore(currentUser, user),
        reasons: generateMatchReasons(currentUser, user)
      }))
      .filter(match => match.score >= parseInt(minScore as string))
      .sort((a, b) => b.score - a.score)
      .slice(0, parseInt(limit as string));

    res.json({
      matches,
      total: matches.length,
      currentUser: {
        name: currentUser.name,
        offers: currentUser.offers,
        needs: currentUser.needs
      }
    });

  } catch (error) {
    console.error('Error buscando matches:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

function generateMatchReasons(currentUser: any, otherUser: any): string[] {
  const reasons: string[] = [];
  
  const currentOffers = Array.isArray(currentUser.offers) ? currentUser.offers : JSON.parse(currentUser.offers || '[]');
  const currentNeeds = Array.isArray(currentUser.needs) ? currentUser.needs : JSON.parse(currentUser.needs || '[]');
  const otherOffers = Array.isArray(otherUser.offers) ? otherUser.offers : JSON.parse(otherUser.offers || '[]');
  const otherNeeds = Array.isArray(otherUser.needs) ? otherUser.needs : JSON.parse(otherUser.needs || '[]');

  // Razones basadas en ofertas/necesidades
  const myOffersForTheirNeeds = currentOffers.filter((offer: string) =>
    otherNeeds.some((need: string) => 
      offer.toLowerCase().includes(need.toLowerCase()) || 
      need.toLowerCase().includes(offer.toLowerCase())
    )
  );

  const theirOffersForMyNeeds = otherOffers.filter((offer: string) =>
    currentNeeds.some((need: string) => 
      offer.toLowerCase().includes(need.toLowerCase()) || 
      need.toLowerCase().includes(offer.toLowerCase())
    )
  );

  if (myOffersForTheirNeeds.length > 0) {
    reasons.push(`Puedes ayudarles con: ${myOffersForTheirNeeds.join(', ')}`);
  }

  if (theirOffersForMyNeeds.length > 0) {
    reasons.push(`Pueden ayudarte con: ${theirOffersForMyNeeds.join(', ')}`);
  }

  // Razones basadas en sector
  if (currentUser.sector && otherUser.sector && 
      currentUser.sector.toLowerCase() === otherUser.sector.toLowerCase()) {
    reasons.push(`Ambos trabajan en ${currentUser.sector}`);
  }

  // Razones basadas en ubicación
  if (currentUser.location && otherUser.location && 
      currentUser.location.toLowerCase() === otherUser.location.toLowerCase()) {
    reasons.push(`Ambos están en ${currentUser.location}`);
  }

  return reasons.slice(0, 3); // Máximo 3 razones
}

export const getAllUsers = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { page = 1, limit = 12, sector, location, search } = req.query;
    
    const skip = (parseInt(page as string) - 1) * parseInt(limit as string);

    // Construir filtros
    const where: any = {
      id: { not: userId }
    };

    if (sector) {
      where.sector = {
        contains: sector as string,
        mode: 'insensitive'
      };
    }

    if (location) {
      where.location = {
        contains: location as string,
        mode: 'insensitive'
      };
    }

    if (search) {
      where.OR = [
        { name: { contains: search as string, mode: 'insensitive' } },
        { company: { contains: search as string, mode: 'insensitive' } },
        { description: { contains: search as string, mode: 'insensitive' } }
      ];
    }

    const users = await prisma.user.findMany({
      where,
      select: {
        id: true,
        name: true,
        company: true,
        sector: true,
        description: true,
        offers: true,
        needs: true,
        location: true,
        website: true,
        linkedinUrl: true,
        avatar: true,
        verified: true,
        createdAt: true
      },
      skip,
      take: parseInt(limit as string),
      orderBy: { createdAt: 'desc' }
    });

    const total = await prisma.user.count({ where });

    res.json({
      users,
      pagination: {
        page: parseInt(page as string),
        limit: parseInt(limit as string),
        total,
        pages: Math.ceil(total / parseInt(limit as string))
      }
    });

  } catch (error) {
    console.error('Error obteniendo usuarios:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const getUserById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const currentUserId = (req as any).userId;

    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        company: true,
        sector: true,
        description: true,
        offers: true,
        needs: true,
        location: true,
        website: true,
        linkedinUrl: true,
        avatar: true,
        verified: true,
        createdAt: true
      }
    });

    if (!user) {
      return res.status(404).json({ message: 'Usuario no encontrado' });
    }

    // Verificar estado de conexión
    const connection = await prisma.connection.findFirst({
      where: {
        OR: [
          { senderId: currentUserId, receiverId: id },
          { senderId: id, receiverId: currentUserId }
        ]
      }
    });

    res.json({
      user,
      connectionStatus: connection?.status || null,
      isConnected: !!connection && connection.status === 'ACCEPTED'
    });

  } catch (error) {
    console.error('Error obteniendo usuario:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};