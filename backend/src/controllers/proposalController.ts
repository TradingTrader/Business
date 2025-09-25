import { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

export const createProposal = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { 
      title, 
      description, 
      type, 
      budget, 
      timeline, 
      requirements, 
      projectId 
    } = req.body;

    const proposal = await prisma.proposal.create({
      data: {
        title,
        description,
        type,
        budget: budget ? parseFloat(budget) : null,
        timeline,
        requirements: requirements || {},
        authorId: userId,
        projectId: projectId || null,
        status: 'OPEN'
      },
      include: {
        author: {
          select: {
            id: true,
            name: true,
            company: true,
            avatar: true,
            trustScore: true,
            successfulProjects: true
          }
        },
        project: {
          select: {
            id: true,
            title: true
          }
        }
      }
    });

    res.status(201).json({
      message: 'Propuesta creada exitosamente',
      proposal
    });

  } catch (error) {
    console.error('Error creando propuesta:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const getAllProposals = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { 
      page = 1, 
      limit = 12, 
      type, 
      minBudget, 
      maxBudget, 
      search 
    } = req.query;

    const skip = (parseInt(page as string) - 1) * parseInt(limit as string);

    const where: any = {
      status: 'OPEN',
      authorId: { not: userId } // No mostrar propias propuestas
    };

    if (type) {
      where.type = type;
    }

    if (minBudget || maxBudget) {
      where.budget = {};
      if (minBudget) where.budget.gte = parseFloat(minBudget as string);
      if (maxBudget) where.budget.lte = parseFloat(maxBudget as string);
    }

    if (search) {
      where.OR = [
        { title: { contains: search as string, mode: 'insensitive' } },
        { description: { contains: search as string, mode: 'insensitive' } }
      ];
    }

    const proposals = await prisma.proposal.findMany({
      where,
      include: {
        author: {
          select: {
            id: true,
            name: true,
            company: true,
            avatar: true,
            trustScore: true,
            successfulProjects: true
          }
        },
        project: {
          select: {
            id: true,
            title: true
          }
        },
        _count: {
          select: { responsesList: true }
        }
      },
      skip,
      take: parseInt(limit as string),
      orderBy: { createdAt: 'desc' }
    });

    const total = await prisma.proposal.count({ where });

    // Calcular score de compatibilidad para cada propuesta
    const currentUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { offers: true, sector: true }
    });

    const proposalsWithScore = proposals.map(proposal => {
      let matchScore = 0;
      
      const userOffers = Array.isArray(currentUser?.offers) ? currentUser.offers : JSON.parse(currentUser?.offers as string || '[]');
      const requirements = proposal.requirements as any || {};
      
      // Score basado en skills requeridos vs ofertas del usuario
      Object.keys(requirements).forEach(req => {
        if (userOffers.some((offer: string) => 
          offer.toLowerCase().includes(req.toLowerCase()) || 
          req.toLowerCase().includes(offer.toLowerCase())
        )) {
          matchScore += 25;
        }
      });

      // Score por trust del autor
      matchScore += proposal.author.trustScore * 0.2;

      // Score por sector similar
      if (currentUser?.sector === proposal.author.company) {
        matchScore += 15;
      }

      return {
        ...proposal,
        matchScore: Math.min(matchScore, 100),
        responseCount: proposal._count.responsesList
      };
    });

    // Ordenar por match score
    proposalsWithScore.sort((a, b) => b.matchScore - a.matchScore);

    res.json({
      proposals: proposalsWithScore,
      pagination: {
        page: parseInt(page as string),
        limit: parseInt(limit as string),
        total,
        pages: Math.ceil(total / parseInt(limit as string))
      }
    });

  } catch (error) {
    console.error('Error obteniendo propuestas:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const respondToProposal = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { proposalId, message, budget, timeline, portfolio } = req.body;

    // Verificar que la propuesta existe y está abierta
    const proposal = await prisma.proposal.findUnique({
      where: { id: proposalId },
      include: {
        author: {
          select: {
            id: true,
            name: true
          }
        }
      }
    });

    if (!proposal) {
      return res.status(404).json({ message: 'Propuesta no encontrada' });
    }

    if (proposal.status !== 'OPEN') {
      return res.status(400).json({ message: 'Esta propuesta ya no acepta respuestas' });
    }

    if (proposal.authorId === userId) {
      return res.status(400).json({ message: 'No puedes responder a tu propia propuesta' });
    }

    // Verificar que no haya respondido antes
    const existingResponse = await prisma.proposalResponse.findUnique({
      where: {
        proposalId_userId: {
          proposalId,
          userId
        }
      }
    });

    if (existingResponse) {
      return res.status(400).json({ message: 'Ya has respondido a esta propuesta' });
    }

    const response = await prisma.proposalResponse.create({
      data: {
        proposalId,
        userId,
        message,
        budget: budget ? parseFloat(budget) : null,
        timeline,
        portfolio: portfolio || {},
        status: 'PENDING'
      }
    });

    // Actualizar contador de respuestas
    await prisma.proposal.update({
      where: { id: proposalId },
      data: {
        responses: { increment: 1 }
      }
    });

    // Crear notificación para el autor de la propuesta
    await prisma.notification.create({
      data: {
        userId: proposal.author.id,
        title: 'Nueva respuesta a tu propuesta',
        message: `Tienes una nueva respuesta para "${proposal.title}"`,
        type: 'PROPOSAL_RECEIVED',
        entityId: response.id
      }
    });

    res.status(201).json({
      message: 'Respuesta enviada exitosamente',
      response
    });

  } catch (error) {
    console.error('Error respondiendo propuesta:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const getMyProposals = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { type = 'created' } = req.query; // 'created' o 'responded'

    if (type === 'created') {
      // Propuestas creadas por el usuario
      const proposals = await prisma.proposal.findMany({
        where: { authorId: userId },
        include: {
          responsesList: {
            include: {
              user: {
                select: {
                  id: true,
                  name: true,
                  company: true,
                  avatar: true,
                  trustScore: true,
                  offers: true
                }
              }
            },
            orderBy: { createdAt: 'desc' }
          },
          _count: {
            select: { responsesList: true }
          }
        },
        orderBy: { createdAt: 'desc' }
      });

      res.json({ proposals });

    } else {
      // Propuestas a las que ha respondido el usuario
      const responses = await prisma.proposalResponse.findMany({
        where: { userId },
        include: {
          proposal: {
            include: {
              author: {
                select: {
                  id: true,
                  name: true,
                  company: true,
                  avatar: true
                }
              }
            }
          }
        },
        orderBy: { createdAt: 'desc' }
      });

      res.json({ responses });
    }

  } catch (error) {
    console.error('Error obteniendo mis propuestas:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

export const acceptProposalResponse = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).userId;
    const { responseId } = req.body;

    const response = await prisma.proposalResponse.findUnique({
      where: { id: responseId },
      include: {
        proposal: {
          include: {
            author: { select: { id: true } }
          }
        },
        user: {
          select: { id: true, name: true }
        }
      }
    });

    if (!response) {
      return res.status(404).json({ message: 'Respuesta no encontrada' });
    }

    if (response.proposal.author.id !== userId) {
      return res.status(403).json({ message: 'No tienes permisos para esta acción' });
    }

    if (response.status !== 'PENDING') {
      return res.status(400).json({ message: 'Esta respuesta ya fue procesada' });
    }

    // Aceptar la respuesta
    await prisma.proposalResponse.update({
      where: { id: responseId },
      data: { status: 'ACCEPTED' }
    });

    // Marcar la propuesta como en revisión
    await prisma.proposal.update({
      where: { id: response.proposalId },
      data: { status: 'IN_REVIEW' }
    });

    // Crear notificación
    await prisma.notification.create({
      data: {
        userId: response.user.id,
        title: '¡Respuesta aceptada!',
        message: `Tu respuesta para "${response.proposal.title}" fue aceptada`,
        type: 'PROPOSAL_RECEIVED',
        entityId: response.proposalId
      }
    });

    res.json({
      message: 'Respuesta aceptada exitosamente'
    });

  } catch (error) {
    console.error('Error aceptando respuesta:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};