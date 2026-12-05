import React, { useEffect, useState, useCallback } from 'react';
import { Member, MemberContextType } from './types';
import { MemberContext, useMemberContext } from './providers/MemberContext';
import wixClient from '@/wixClient';
import { resumeSignIn, startLogin } from '@/lib/wixSession';

/**
 * MemberProvider component that wraps the app and provides member context
 */
export function MemberProvider({ children }: { children: React.ReactNode }) {
  const [member, setMember] = useState<Member | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  const loadCurrentMember = useCallback(async () => {
    try {
      setIsLoading(true);
      // Check if user is authenticated by looking for tokens
      if (wixClient.auth.loggedIn()) {
        const response = await wixClient.members.getCurrentMember({
          fieldsets: ['FULL' as any]
        });
        const currentMember = response.member as unknown as Member;
        
        setMember(currentMember || null);
        setIsAuthenticated(!!currentMember);
      } else {
        setMember(null);
        setIsAuthenticated(false);
      }
    } catch (error) {
      console.error('Failed to load current member:', error);
      setMember(null);
      setIsAuthenticated(false);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Load current member on mount
  useEffect(() => {
    loadCurrentMember();
  }, [loadCurrentMember]);

  // Finish a sign-in renewal started from checkout
  useEffect(() => {
    resumeSignIn().catch(error => console.error('Failed to resume sign-in:', error));
  }, []);

  const login = useCallback(async () => {
    try {
      await startLogin(window.location.href);
    } catch (error) {
      console.error('Failed to initiate login:', error);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      // Clear local state first
      localStorage.removeItem('wix_tokens');
      setMember(null);
      setIsAuthenticated(false);
      
      // Generate Wix logout URL and redirect
      const { logoutUrl } = await wixClient.auth.logout(window.location.origin);
      window.location.href = logoutUrl;
    } catch (error) {
      console.error('Failed to logout:', error);
    }
  }, []);

  const clearMember = useCallback(() => {
    setMember(null);
    setIsAuthenticated(false);
    localStorage.removeItem('wix_tokens');
  }, []);

  const value: MemberContextType = {
    member,
    isAuthenticated,
    isLoading,
    actions: {
      loadCurrentMember,
      login,
      logout,
      clearMember,
    },
  };

  return (
    <MemberContext.Provider value={value}>
      {children}
    </MemberContext.Provider>
  );
}

/**
 * Hook to use member context
 */
export function useMember() {
  return useMemberContext();
}

export type { Member } from './types';
