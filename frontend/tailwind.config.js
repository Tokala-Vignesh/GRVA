/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        // Canvas & Surface tokens matching the reference video
        canvas: {
          DEFAULT: '#F3F4F8',
          subtle: '#EEF0F5',
          dark: '#E5E8EF',
        },
        surface: {
          DEFAULT: '#FFFFFF',
          hover: '#F8FAFC',
          active: '#F1F5F9',
          border: '#E2E8F0',
          borderSubtle: '#EDF2F7',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        // Cloud Provider Distinct Accents (All 14 Platforms)
        aws: '#FF9900',
        gcp: '#4285F4',
        azure: '#0089D6',
        oci: '#C74634',
        digitalocean: '#0080FF',
        hetzner: '#D50C2D',
        render: '#46E3B7',
        cloudflare: '#F38020',
        vercel: '#0F172A',
        supabase: '#3ECF8E',
        flyio: '#7B39ED',
        docker: '#2496ED',
        kubernetes: '#326CE5',
        private: '#10B981',
        // Agent Category Accent Colors from reference UI
        agent: {
          sales: '#10B981',
          finance: '#8B5CF6',
          marketing: '#F97316',
          ops: '#334155',
          people: '#3B82F6',
          legal: '#F59E0B',
          security: '#EC4899',
        },
        // Enterprise Observability System Tokens
        cs: {
          bg: '#F3F4F8',
          sidebar: '#FFFFFF',
          panel: '#FFFFFF',
          surface: '#F8FAFC',
          border: '#E2E8F0',
          text: '#0F172A',
          secondary: '#64748B',
          muted: '#94A3B8',
          accent: '#0F172A',
          success: '#10B981',
          warning: '#F59E0B',
          error: '#EF4444',
          info: '#3B82F6',
        },
      },
      borderRadius: {
        '2xl': '16px',
        '3xl': '24px',
        '4xl': '32px',
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      boxShadow: {
        'card': '0 2px 10px rgba(0, 0, 0, 0.03), 0 1px 3px rgba(0, 0, 0, 0.02)',
        'card-hover': '0 10px 25px -5px rgba(0, 0, 0, 0.06), 0 8px 10px -6px rgba(0, 0, 0, 0.03)',
        'floating': '0 20px 40px -15px rgba(0, 0, 0, 0.08)',
        'pill': '0 1px 3px rgba(0, 0, 0, 0.05)',
      },
    },
  },
  plugins: [],
}
