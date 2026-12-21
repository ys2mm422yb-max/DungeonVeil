"""Publish an already admitted pair of tablet Product inventories on disk."""
from contextlib import ExitStack
from bounded import stage_pair
from quarantine import Quarantine

def publish_verified_pair(parent_fd,target,a,b,**limits):
    """The verifier must supply independently admitted paths and held readers."""
    with ExitStack() as closer:
        class Sink:
            transaction=None
            def open(self,path):
                if self.transaction is None:
                    # stage_pair validates shape, paths and totals before first open.
                    expected={p:(size,digest) for p,size,digest,_ in (*a,*b)}
                    self.transaction=closer.enter_context(Quarantine(parent_fd,target,expected))
                return self.transaction.open(path)
            def publish(self):
                for path in self.transaction.expected:
                    self.transaction.finish(path)
                self.transaction.commit()
            def abort(self):
                # ExitStack closes/removes the stage while retaining the primary error.
                pass
        stage_pair(a,b,Sink(),**limits)
