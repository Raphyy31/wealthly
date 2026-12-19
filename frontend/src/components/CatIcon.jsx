// ============================================================================
// Icône de catégorie — remplace les emojis (audit 2026-12).
//
// Les catégories gardent un emoji comme identifiant d'icône (en base, dans les
// règles, dans les catégories créées par l'utilisateur) : on ne migre pas les
// données. Ce composant traduit cet identifiant en icône au trait (lucide),
// cohérente avec le reste de l'interface. Quelques catégories qui partagent le
// même emoji sont départagées par leur id.
// Emoji inconnu (ancien choix libre) → étiquette générique.
// ============================================================================
import React from 'react';
import {
  ArrowLeftRight, Apple, Bath, BedDouble, Bike, Blocks, Bone, BookOpen,
  Briefcase, Brush, Building2, CarTaxiFront, Car, ChartColumn, CircleHelp,
  CircleParking, Clapperboard, ClipboardList, Cloud, Coffee, Cog, CreditCard,
  Croissant, Carrot, Dog, Drama, Droplet, Dumbbell, FileText, Flower2, Fuel,
  Gamepad2, Gift, GraduationCap, HandCoins, HandHelping, Handshake, HeartPulse,
  Hospital, House, KeyRound, Landmark, Laptop, Library, Lightbulb, Milk, Music,
  Newspaper, Package, Palette, PawPrint, PiggyBank, Pill, Plane, PlaneTakeoff,
  Repeat, Banknote, Sandwich, Scissors, Shield, Shirt, ShoppingBag,
  ShoppingCart, Smartphone, Smile, Snowflake, Sofa, Soup, Sparkles, SprayCan,
  Stethoscope, Store, Tag, Ticket, TrainFront, TramFront, TrendingUp, Trophy,
  Undo2, Users, UtensilsCrossed, Wallet, Wifi, Wine, Wrench, Zap, Baby,
  Brain, Target, User,
} from 'lucide-react';

const EMOJI = {
  '💰': HandCoins, '💼': Briefcase, '💻': Laptop, '🏘': Building2, '📈': TrendingUp,
  '👨‍👩‍👧': Users, '👥': Users, '↩': Undo2, '💵': Banknote,
  '🏠': House, '🔑': KeyRound, '🏢': Building2, '🔧': Wrench, '🛠': Wrench,
  '🛋': Sofa, '🧴': SprayCan, '🧹': SprayCan, '👔': Shirt, '🤲': HandHelping,
  '⚡': Zap, '💡': Lightbulb, '💧': Droplet, '📶': Wifi,
  '🛡': Shield, '🏡': House, '🚙': Car, '❤‍🩹': HeartPulse, '🤝': Handshake, '📋': ClipboardList,
  '📱': Smartphone, '🎬': Clapperboard, '🎵': Music, '☁': Cloud, '🏋': Dumbbell,
  '📰': Newspaper, '🍎': Apple,
  '🛒': ShoppingCart, '🏪': Store, '🧊': Snowflake, '🥕': Carrot, '🥖': Croissant,
  '🍽': UtensilsCrossed, '🍷': Wine, '🍔': Sandwich, '☕': Coffee, '🛵': Bike,
  '🚗': Car, '⛽': Fuel, '🅿': CircleParking, '🚇': TramFront, '🚕': CarTaxiFront, '🔩': Cog,
  '🛍': ShoppingBag, '👕': Shirt, '🎁': Gift, '📦': Package,
  '🎭': Drama, '🎟': Ticket, '⚽': Trophy, '📖': BookOpen, '🎮': Gamepad2,
  '✈': Plane, '🛫': PlaneTakeoff, '🏨': BedDouble, '🚄': TrainFront,
  '⚕': Stethoscope, '🩺': Stethoscope, '💊': Pill, '🦷': Smile, '💆': Flower2, '🏥': Hospital,
  '👶': Baby, '🧸': Blocks, '🍱': Soup, '🍼': Milk, '🎨': Palette, '🎓': GraduationCap,
  '📚': Library, '🏛': Landmark, '📑': FileText,
  '🏦': Landmark, '💳': CreditCard, '📊': ChartColumn, '🔄': Repeat, '💸': Banknote,
  '💅': Sparkles, '✂': Scissors, '💄': Brush, '🧼': Bath, '🛁': Bath,
  '🐾': PawPrint, '🦮': Bone, '🐶': Dog,
  '❓': CircleHelp, '?': CircleHelp, '🏷': Tag, '↔': ArrowLeftRight,
  '👤': User, '👪': Users, '🎯': Target, '🧠': Brain, '✨': Sparkles,
};

// Catégories qui partagent un emoji avec une autre : on les départage par id.
const BY_ID = {
  savings: PiggyBank,
  loans: HandCoins,
  transfer: ArrowLeftRight,
  internal_transfer: ArrowLeftRight,
  cash: Wallet,
  uncategorized: CircleHelp,
};

// Les emojis arrivent avec ou sans sélecteur de variante (U+FE0F) selon la
// source (base, constantes, saisie) : on l'ignore pour la recherche.
const norm = (s) => String(s || '').replace(/\uFE0F/g, '').trim();

export function resolveCatIcon(icon, id) {
  return (id && BY_ID[id]) || EMOJI[norm(icon)] || null;
}

export function CatIcon({ icon, id, size = 16, strokeWidth = 1.8, className, style, title }) {
  const Cmp = resolveCatIcon(icon, id) || Tag;
  return (
    <Cmp
      size={size}
      strokeWidth={strokeWidth}
      className={className}
      style={{ flex: 'none', ...style }}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    />
  );
}

export default CatIcon;
