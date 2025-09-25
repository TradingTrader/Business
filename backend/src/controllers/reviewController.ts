import { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

export const createReview = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { receiverId, rating, comment, category, projectId } = req.body;

    if (userId === receiverId) {
      return res.status(400).json({ message: 'No puedes hacerte una review a ti mismo' });
    }

    // Verificar que existe una conexión o colaboración previa
    const hasConnection = await prisma.connection.findFirst({
      where: {
        OR: [
          { senderId: userId, receiverId, status: 'ACCEPTED' },
          { senderId: receiverId, receiverId: userId, status: 'ACCEPTED' }
        ]
      }
    });

    const hasCollaboration = projectId ? await prisma.projectMember.findFirst({
      where: {
        projectId,
        userId: receiverId,
        status: 'ACTIVE'
      }
    }) : null;

    if (!hasConnection && !hasCollaboration) {
      return res.status(403).json({ 
        message: 'Solo puedes hacer reviews a usuarios con quienes has colaborado' 
      });
    }

    // Verificar que no haya una review previa en la misma categoría
    const existingReview = await prisma.review.findUnique({
      where: {
        authorId_receiverId_projectId: {
          authorId: userId,
          receiverId,
          projectId: projectId || null
        }
      }
    });

    if (existingReview) {
      return res.status(400).json({ message: 'Ya has hecho una review a este usuario en este contexto' });
    }

    const review = await prisma.review.create({
      data: {
        rating,
        comment,
        category,
        projectId: projectId || null,
        authorId: userId,
        receiverId,
        isVerified: !!projectId // Reviews de proyectos son más confiables
      },
      include: {
        author: {
          select: {
            id: true,
            name: true,
            avatar: true
          }
        }
      }
    });

    // Actualizar trust score del usuario
    await updateUserTrustScore(receiverId);

    // Crear notificación
    const receiver = await prisma.user.findUnique({
      where: { id: receiverId },
      select: { name: true }
    });

    await prisma.notification.create({
      data: {
        userId: receiverId,
        title: 'Nueva review recibida',
        message: `${review.author.name} te ha dejado una review de ${rating} estrellas`,
        type: 'REVIEW_RECEIVED',
        entityId: review.id
      }
    });

    res.status(201).json({
      message: 'Review creada exitosamente',
      review
    });

  } catch (error) {
    console.error('Error creando review:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

async function updateUserTrustScore(userId: string) {
  try {
    const reviews = await prisma.review.findMany({
      where: { receiverId: userId }
    });

    if (reviews.length === 0) return;

    // Calcular promedio ponderado
    let totalScore = 0;
    let totalWeight = 0;

    reviews.forEach(review => {
      const weight = review.isVerified ? 1.5 : 1; // Reviews verificadas pesan más
      totalScore += review.rating * weight;
      totalWeight += weight;
    });

    const averageRating = totalScore / totalWeight;
    
    // Convertir a escala de 0-100
    const trustScore = Math.min((averageRating * 20), 100);

    await prisma.user.update({
      where: { id: userId },
      data: { trustScore }
    });

  } catch (error) {
    console.error('Error actualizando trust score:', error);
  }
}

export const getUserReviews = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const { category } = req.query;

    const where: any = { receiverId: userId };
    if (category) {
      where.category = category;
    }

    const reviews = await prisma.review.findMany({
      where,
      include: {
        author: {
          select: {
            id: true,
            name: true,
            company: true,
            avatar: true,
            trustScore: true
          }
        },
        project: {
          select: {
            id: true,
            title: true
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    // Calcular estadísticas
    const stats = {
      totalReviews: reviews.length,
      averageRating: reviews.length > 0 
        ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length 
        : 0,
      distribution: {
        5: reviews.filter(r => r.rating === 5).length,
        4: reviews.filter(r => r.rating === 4).length,
        3: reviews.filter(r => r.rating === 3).length,
        2: reviews.filter(r => r.rating === 2).length,
        1: reviews.filter(r => r.rating === 1).length,
      },
      categories: {}
    };

    // Estadísticas por categoría
    const categories = [...new Set(reviews.map(r => r.category))];
    categories.forEach(cat => {
      const catReviews = reviews.filter(r => r.category === cat);
      (stats.categories as any)[cat] = {
        count: catReviews.length,
        average: catReviews.reduce((sum, r) => sum + r.rating, 0) / catReviews.length
      };
    });

    res.json({
      reviews,
      stats
    });

  } catch (error) {
    console.error('Error obteniendo reviews:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const reportUser = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { reportedUserId, reason, description, evidence } = req.body;

    if (userId === reportedUserId) {
      return res.status(400).json({ message: 'No puedes reportarte a ti mismo' });
    }

    // Crear el reporte (usando el sistema de notificaciones para admin)
    await prisma.notification.create({
      data: {
        userId: 'admin', // ID especial para admin
        title: `Reporte de usuario`,
        message: `Usuario ${userId} reportó a ${reportedUserId} por ${reason}`,
        type: 'REVIEW_RECEIVED', // Reutilizamos este tipo
        entityId: reportedUserId
      }
    });

    res.json({
      message: 'Reporte enviado exitosamente. Será revisado por nuestro equipo.'
    });

  } catch (error) {
    console.error('Error enviando reporte:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};