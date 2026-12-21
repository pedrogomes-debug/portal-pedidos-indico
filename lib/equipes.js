/*
 * Equipes da Indico, usadas no cadastro de pessoas (/admin) e no direcionamento dos briefings (PO).
 * Esta é a única lista: o servidor valida por ela e o navegador recebe a mesma em /equipes.js.
 *
 * Para adicionar uma equipe: inclua aqui (id curto, sem acento, e nome) e dê uma cor a ela em
 * public/briefing/portal.css (regras .eq-<id>), senão ela aparece cinza no Kanban/Gantt.
 */

const EQUIPES = {
  criacao: "Criação",
  desenvolvimento: "Desenvolvimento",
  "customer-success": "Customer Success",
  infraestrutura: "Infraestrutura",
  dados: "Dados",
};

const IDS = new Set(Object.keys(EQUIPES));
const nomes = () => Object.values(EQUIPES);
// Script servido em GET /equipes.js: a mesma lista no navegador (admin, Portal do PO, agenda).
const script = () => `window.HUB_EQUIPES = ${JSON.stringify(EQUIPES)};\n`;

module.exports = { EQUIPES, IDS, nomes, script };
